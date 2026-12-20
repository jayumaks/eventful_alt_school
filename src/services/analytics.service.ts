import { z } from 'zod';
import { AppDataSource } from '../config/database';
import { cache, keys, remember } from '../cache/cache';
import { Event } from '../entities/Event';
import { Payment } from '../entities/Payment';
import { Ticket } from '../entities/Ticket';
import { User } from '../entities/User';
import { forbidden, notFound } from '../utils/errors';
import { koboToNaira } from '../utils/time';

const ANALYTICS_TTL = 60;

interface TicketStats {
  eventId: string;
  ticketsSold: number;
  attendees: number;
  checkedInTickets: number;
  checkedInAttendees: number;
}

/** Ticket counts grouped by event (optionally for several events). */
async function ticketStats(eventIds: string[]): Promise<Map<string, TicketStats>> {
  if (!eventIds.length) return new Map();
  const rows = await AppDataSource.getRepository(Ticket)
    .createQueryBuilder('t')
    .select('t.eventId', 'eventId')
    .addSelect('COUNT(*)', 'ticketsSold')
    .addSelect('COUNT(DISTINCT t.userId)', 'attendees')
    .addSelect(`SUM(CASE WHEN t.status = 'used' THEN 1 ELSE 0 END)`, 'checkedInTickets')
    .addSelect(`COUNT(DISTINCT CASE WHEN t.status = 'used' THEN t.userId END)`, 'checkedInAttendees')
    .where('t.eventId IN (:...ids)', { ids: eventIds })
    .groupBy('t.eventId')
    .getRawMany();
  return new Map(
    rows.map((r) => [
      r.eventId,
      {
        eventId: r.eventId,
        ticketsSold: Number(r.ticketsSold),
        attendees: Number(r.attendees),
        checkedInTickets: Number(r.checkedInTickets),
        checkedInAttendees: Number(r.checkedInAttendees),
      },
    ]),
  );
}

async function revenueByEvent(eventIds: string[]): Promise<Map<string, number>> {
  if (!eventIds.length) return new Map();
  const rows = await AppDataSource.getRepository(Payment)
    .createQueryBuilder('p')
    .select('p.eventId', 'eventId')
    .addSelect('SUM(p.amountKobo)', 'revenue')
    .where('p.eventId IN (:...ids)', { ids: eventIds })
    .andWhere(`p.status = 'success'`)
    .groupBy('p.eventId')
    .getRawMany();
  return new Map(rows.map((r) => [r.eventId, Number(r.revenue)]));
}

const pct = (a: number, b: number) => (b === 0 ? 0 : Math.round((a / b) * 1000) / 10);

/** All-time numbers across every event a creator owns, plus a per-event breakdown. */
export async function creatorOverview(creatorId: string) {
  const version = await cache.getCounter(keys.creatorVersion(creatorId));
  return remember(`analytics:overview:${creatorId}:v${version}`, ANALYTICS_TTL, async () => {
    const events = await AppDataSource.getRepository(Event).find({ where: { creatorId }, order: { startsAt: 'ASC' } });
    const ids = events.map((e) => e.id);
    const [stats, revenue] = await Promise.all([ticketStats(ids), revenueByEvent(ids)]);

    // Unique people across ALL events can't be derived by summing per-event numbers.
    let uniqueAttendees = 0;
    let uniqueCheckedIn = 0;
    if (ids.length) {
      const row = await AppDataSource.getRepository(Ticket)
        .createQueryBuilder('t')
        .select('COUNT(DISTINCT t.userId)', 'attendees')
        .addSelect(`COUNT(DISTINCT CASE WHEN t.status = 'used' THEN t.userId END)`, 'checkedIn')
        .where('t.eventId IN (:...ids)', { ids })
        .getRawOne();
      uniqueAttendees = Number(row?.attendees ?? 0);
      uniqueCheckedIn = Number(row?.checkedIn ?? 0);
    }

    const perEvent = events.map((e) => {
      const s = stats.get(e.id);
      return {
        eventId: e.id,
        title: e.title,
        startsAt: e.startsAt,
        capacity: e.capacity,
        ticketsSold: s?.ticketsSold ?? 0,
        attendees: s?.attendees ?? 0,
        checkedInTickets: s?.checkedInTickets ?? 0,
        revenue: koboToNaira(revenue.get(e.id) ?? 0),
      };
    });
    const totalTickets = perEvent.reduce((n, e) => n + e.ticketsSold, 0);
    const totalChecked = perEvent.reduce((n, e) => n + e.checkedInTickets, 0);
    return {
      totalEvents: events.length,
      totalTicketsSold: totalTickets,
      totalAttendees: uniqueAttendees,
      totalCheckedInAttendees: uniqueCheckedIn,
      totalCheckedInTickets: totalChecked,
      checkInRatePercent: pct(totalChecked, totalTickets),
      totalRevenue: koboToNaira([...revenue.values()].reduce((a, b) => a + b, 0)),
      currency: 'NGN',
      events: perEvent,
    };
  });
}

/** Numbers for one event: tickets sold, buyers, and how many of them were scanned at the door. */
export async function eventAnalytics(creatorId: string, eventId: string) {
  const event = await AppDataSource.getRepository(Event).findOneBy({ id: eventId });
  if (!event) throw notFound('Event not found');
  if (event.creatorId !== creatorId) throw forbidden('You can only view analytics for your own events');

  const version = await cache.getCounter(keys.creatorVersion(creatorId));
  return remember(`analytics:event:${eventId}:v${version}`, ANALYTICS_TTL, async () => {
    const [stats, revenue] = await Promise.all([ticketStats([eventId]), revenueByEvent([eventId])]);
    const s = stats.get(eventId);
    const byStatus = await AppDataSource.getRepository(Payment)
      .createQueryBuilder('p')
      .select('p.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .where('p.eventId = :eventId', { eventId })
      .groupBy('p.status')
      .getRawMany();
    const ticketsSold = s?.ticketsSold ?? 0;
    return {
      eventId,
      title: event.title,
      capacity: event.capacity,
      ticketsSold,
      ticketsRemaining: Math.max(0, event.capacity - event.ticketsSold),
      attendees: s?.attendees ?? 0, // distinct eventees who bought tickets
      checkedInTickets: s?.checkedInTickets ?? 0, // tickets whose QR code was scanned
      checkedInAttendees: s?.checkedInAttendees ?? 0, // distinct eventees who were scanned
      checkInRatePercent: pct(s?.checkedInTickets ?? 0, ticketsSold),
      revenue: koboToNaira(revenue.get(eventId) ?? 0),
      currency: event.currency,
      paymentsByStatus: Object.fromEntries(byStatus.map((r) => [r.status, Number(r.count)])),
    };
  });
}

export const paymentListSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  eventId: z.string().uuid().optional(),
  status: z.enum(['pending', 'success', 'failed', 'refund_required']).optional(),
});

/** Payments for every event the creator owns, with payer details. */
export async function creatorPayments(creatorId: string, q: z.infer<typeof paymentListSchema>) {
  const base = () => {
    const qb = AppDataSource.getRepository(Payment)
      .createQueryBuilder('p')
      .innerJoin(Event, 'e', 'e.id = p.eventId')
      .leftJoin(User, 'u', 'u.id = p.userId')
      .where('e.creatorId = :creatorId', { creatorId });
    if (q.eventId) qb.andWhere('p.eventId = :eventId', { eventId: q.eventId });
    if (q.status) qb.andWhere('p.status = :status', { status: q.status });
    return qb;
  };

  const total = await base().getCount();
  const rows = await base()
    .select([
      'p.id AS "id"',
      'p.reference AS "reference"',
      'p.eventId AS "eventId"',
      'e.title AS "eventTitle"',
      'p.quantity AS "quantity"',
      'p.amountKobo AS "amountKobo"',
      'p.currency AS "currency"',
      'p.status AS "status"',
      'p.channel AS "channel"',
      'p.paidAt AS "paidAt"',
      'p.createdAt AS "createdAt"',
      'u.name AS "payerName"',
      'u.email AS "payerEmail"',
    ])
    .orderBy('p.createdAt', 'DESC')
    .offset((q.page - 1) * q.limit)
    .limit(q.limit)
    .getRawMany();

  const totals = await base()
    .select('SUM(p.amountKobo)', 'sum')
    .andWhere(`p.status = 'success'`)
    .getRawOne();

  return {
    data: rows.map((r) => ({
      id: r.id,
      reference: r.reference,
      eventId: r.eventId,
      eventTitle: r.eventTitle,
      quantity: Number(r.quantity),
      amount: koboToNaira(Number(r.amountKobo)),
      currency: r.currency,
      status: r.status,
      channel: r.channel,
      paidAt: r.paidAt,
      createdAt: r.createdAt,
      payer: { name: r.payerName, email: r.payerEmail },
    })),
    page: q.page,
    limit: q.limit,
    total,
    totalPages: Math.ceil(total / q.limit),
    totalSuccessfulAmount: koboToNaira(Number(totals?.sum ?? 0)),
  };
}

export async function myPayments(userId: string) {
  const rows = await AppDataSource.getRepository(Payment).find({ where: { userId }, order: { createdAt: 'DESC' } });
  return rows.map((p) => ({
    id: p.id,
    reference: p.reference,
    eventId: p.eventId,
    quantity: p.quantity,
    amount: koboToNaira(p.amountKobo),
    currency: p.currency,
    status: p.status,
    paidAt: p.paidAt,
    createdAt: p.createdAt,
  }));
}
