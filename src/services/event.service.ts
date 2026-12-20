import { z } from 'zod';
import { Brackets } from 'typeorm';
import { AppDataSource } from '../config/database';
import { cache, keys, remember } from '../cache/cache';
import { env } from '../config/env';
import { Event } from '../entities/Event';
import { Ticket } from '../entities/Ticket';
import { User } from '../entities/User';
import { badRequest, conflict, forbidden, notFound } from '../utils/errors';
import { koboToNaira, nairaToKobo, normalizeOffsets, reminderSpecSchema } from '../utils/time';
import { resyncEventReminders } from './reminder.service';

const repo = () => AppDataSource.getRepository(Event);

const dateField = z.coerce.date();

const baseFields = {
  title: z.string().trim().min(3).max(150),
  description: z.string().trim().min(1).max(5000),
  category: z.string().trim().toLowerCase().min(1).max(50).default('other'),
  venue: z.string().trim().min(2).max(200),
  startsAt: dateField,
  endsAt: dateField.nullable().optional(),
  /** Price in Naira. 0 = free. */
  price: z.number().min(0).max(100_000_000),
  capacity: z.number().int().min(1).max(1_000_000),
  imageUrl: z.string().url().nullable().optional(),
  /** Reminders sent to every ticket holder, e.g. [{amount:1,unit:'days'},{amount:1,unit:'weeks'}] */
  reminders: z.array(reminderSpecSchema).max(10).optional(),
};

export const createEventSchema = z
  .object(baseFields)
  .refine((v) => v.startsAt.getTime() > Date.now(), { message: 'startsAt must be in the future', path: ['startsAt'] })
  .refine((v) => !v.endsAt || v.endsAt > v.startsAt, { message: 'endsAt must be after startsAt', path: ['endsAt'] });

export const updateEventSchema = z
  .object({ ...baseFields, category: baseFields.category.unwrap() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Provide at least one field to update' });

export const listEventsSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  category: z.string().trim().toLowerCase().optional(),
  q: z.string().trim().max(100).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  /** Defaults to true: eventees mostly care about events they can still attend. */
  upcoming: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
});

export function toEventDTO(e: Event) {
  return {
    id: e.id,
    creatorId: e.creatorId,
    title: e.title,
    description: e.description,
    category: e.category,
    venue: e.venue,
    startsAt: e.startsAt,
    endsAt: e.endsAt,
    price: koboToNaira(e.priceKobo),
    currency: e.currency,
    capacity: e.capacity,
    ticketsSold: e.ticketsSold,
    ticketsRemaining: Math.max(0, e.capacity - e.ticketsSold),
    reminderOffsetsMinutes: e.reminderOffsetsMinutes,
    imageUrl: e.imageUrl,
    shareUrl: `${env.appUrl}/share/events/${e.id}`,
    createdAt: e.createdAt,
  };
}
export type EventDTO = ReturnType<typeof toEventDTO>;

/** Any change to events invalidates cached lists; creator analytics are invalidated separately. */
export async function invalidateEventCaches(event: { id: string; creatorId: string }) {
  await cache.del(keys.event(event.id));
  await cache.incr(keys.eventsVersion);
  await cache.incr(keys.creatorVersion(event.creatorId));
}

export async function createEvent(creatorId: string, input: z.infer<typeof createEventSchema>) {
  const event = await repo().save(
    repo().create({
      creatorId,
      title: input.title,
      description: input.description,
      category: input.category,
      venue: input.venue,
      startsAt: input.startsAt,
      endsAt: input.endsAt ?? null,
      priceKobo: nairaToKobo(input.price),
      capacity: input.capacity,
      reminderOffsetsMinutes: normalizeOffsets(input.reminders),
      imageUrl: input.imageUrl ?? null,
    }),
  );
  await invalidateEventCaches(event);
  return toEventDTO(event);
}

/** Cached lookup of the raw entity (JSON-serialised in the cache, so dates are revived). */
export async function getEventEntity(id: string): Promise<Event> {
  const cached = await cache.get<Event>(keys.event(id));
  if (cached) return reviveEvent(cached);
  const event = await repo().findOneBy({ id });
  if (!event) throw notFound('Event not found');
  await cache.set(keys.event(id), event, 300);
  return event;
}

function reviveEvent(e: Event): Event {
  return Object.assign(new Event(), e, {
    startsAt: new Date(e.startsAt),
    endsAt: e.endsAt ? new Date(e.endsAt) : null,
    createdAt: new Date(e.createdAt),
    updatedAt: new Date(e.updatedAt),
  });
}

export async function getEvent(id: string) {
  return toEventDTO(await getEventEntity(id));
}

export async function listEvents(q: z.infer<typeof listEventsSchema>) {
  const version = await cache.getCounter(keys.eventsVersion);
  // The "upcoming" flag depends on the clock, so bucket the key per minute.
  const bucket = q.upcoming ? Math.floor(Date.now() / 60_000) : 0;
  const key = `events:list:v${version}:${bucket}:${JSON.stringify([q.page, q.limit, q.category, q.q, q.from, q.to, q.upcoming])}`;
  return remember(key, 60, async () => {
    const qb = repo().createQueryBuilder('e');
    if (q.upcoming) qb.andWhere('e.startsAt > :now', { now: new Date() });
    if (q.category) qb.andWhere('e.category = :category', { category: q.category });
    if (q.from) qb.andWhere('e.startsAt >= :from', { from: q.from });
    if (q.to) qb.andWhere('e.startsAt <= :to', { to: q.to });
    if (q.q) {
      const like = `%${q.q.toLowerCase()}%`;
      qb.andWhere(
        new Brackets((b) =>
          b.where('LOWER(e.title) LIKE :like', { like }).orWhere('LOWER(e.description) LIKE :like', { like }).orWhere('LOWER(e.venue) LIKE :like', { like }),
        ),
      );
    }
    const [rows, total] = await qb
      .orderBy('e.startsAt', 'ASC')
      .skip((q.page - 1) * q.limit)
      .take(q.limit)
      .getManyAndCount();
    return { data: rows.map(toEventDTO), page: q.page, limit: q.limit, total, totalPages: Math.ceil(total / q.limit) };
  });
}

export async function listCreatorEvents(creatorId: string) {
  const rows = await repo().find({ where: { creatorId }, order: { startsAt: 'ASC' } });
  return rows.map(toEventDTO);
}

async function ownedEvent(creatorId: string, id: string): Promise<Event> {
  const event = await repo().findOneBy({ id });
  if (!event) throw notFound('Event not found');
  if (event.creatorId !== creatorId) throw forbidden('You can only manage events you created');
  return event;
}

export async function updateEvent(creatorId: string, id: string, input: z.infer<typeof updateEventSchema>) {
  const event = await ownedEvent(creatorId, id);
  const timeOrRemindersChanged = input.startsAt !== undefined || input.reminders !== undefined;

  if (input.capacity !== undefined && input.capacity < event.ticketsSold)
    throw conflict(`Capacity cannot be lower than the ${event.ticketsSold} tickets already sold`);
  if (input.price !== undefined && input.price !== koboToNaira(event.priceKobo) && event.ticketsSold > 0)
    throw conflict('Price cannot be changed after tickets have been sold');
  const startsAt = input.startsAt ?? event.startsAt;
  const endsAt = input.endsAt === undefined ? event.endsAt : input.endsAt;
  if (input.startsAt && input.startsAt.getTime() <= Date.now()) throw badRequest('startsAt must be in the future');
  if (endsAt && endsAt <= startsAt) throw badRequest('endsAt must be after startsAt');

  Object.assign(event, {
    ...(input.title !== undefined && { title: input.title }),
    ...(input.description !== undefined && { description: input.description }),
    ...(input.category !== undefined && { category: input.category }),
    ...(input.venue !== undefined && { venue: input.venue }),
    ...(input.imageUrl !== undefined && { imageUrl: input.imageUrl }),
    ...(input.capacity !== undefined && { capacity: input.capacity }),
    ...(input.price !== undefined && { priceKobo: nairaToKobo(input.price) }),
    startsAt,
    endsAt,
  });
  if (input.reminders !== undefined) event.reminderOffsetsMinutes = normalizeOffsets(input.reminders);

  const saved = await repo().save(event);
  if (timeOrRemindersChanged) await resyncEventReminders(saved);
  await invalidateEventCaches(saved);
  return toEventDTO(saved);
}

export async function deleteEvent(creatorId: string, id: string) {
  const event = await ownedEvent(creatorId, id);
  if (event.ticketsSold > 0) throw conflict('Cannot delete an event that already has tickets sold');
  await repo().delete({ id });
  await invalidateEventCaches(event);
}

/** Eventees holding tickets for an event (creator only). */
export async function listAttendees(creatorId: string, eventId: string) {
  await ownedEvent(creatorId, eventId);
  const rows = await AppDataSource.getRepository(Ticket)
    .createQueryBuilder('t')
    .innerJoin(User, 'u', 'u.id = t.userId')
    .select(['t.id AS "ticketId"', 't.status AS "status"', 't.scannedAt AS "scannedAt"', 't.createdAt AS "purchasedAt"', 'u.id AS "userId"', 'u.name AS "name"', 'u.email AS "email"'])
    .where('t.eventId = :eventId', { eventId })
    .orderBy('t.createdAt', 'ASC')
    .getRawMany();
  return rows;
}
