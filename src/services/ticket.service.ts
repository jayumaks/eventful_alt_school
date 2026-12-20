import crypto from 'crypto';
import { z } from 'zod';
import { In } from 'typeorm';
import { AppDataSource } from '../config/database';
import { env } from '../config/env';
import { Event } from '../entities/Event';
import { Payment } from '../entities/Payment';
import { Ticket } from '../entities/Ticket';
import { User } from '../entities/User';
import { badRequest, conflict, forbidden, notFound } from '../utils/errors';
import { koboToNaira } from '../utils/time';
import { getEventEntity, invalidateEventCaches } from './event.service';
import * as paystack from './paystack.service';
import { parseQrPayload } from './qr.service';
import { createCreatorRemindersFor } from './reminder.service';

export const purchaseSchema = z.object({
  quantity: z.number().int().min(1).max(10).default(1),
  /** Where Paystack should send the buyer's browser after payment. Defaults to this API's callback. */
  callbackUrl: z.string().url().optional(),
});

export const scanSchema = z.object({ code: z.string().min(10).max(500) });

const payments = () => AppDataSource.getRepository(Payment);
const tickets = () => AppDataSource.getRepository(Ticket);

export const toPaymentDTO = (p: Payment) => ({
  id: p.id,
  reference: p.reference,
  eventId: p.eventId,
  userId: p.userId,
  quantity: p.quantity,
  amount: koboToNaira(p.amountKobo),
  currency: p.currency,
  status: p.status,
  channel: p.channel,
  paidAt: p.paidAt,
  createdAt: p.createdAt,
});

export const toTicketDTO = (t: Ticket, event?: Event) => ({
  id: t.id,
  eventId: t.eventId,
  status: t.status,
  scannedAt: t.scannedAt,
  purchasedAt: t.createdAt,
  qrUrl: `${env.appUrl}/api/tickets/${t.id}/qr`,
  ...(event && { event: { id: event.id, title: event.title, venue: event.venue, startsAt: event.startsAt } }),
});

/** Starts a purchase. Paid events return a Paystack checkout URL; free events issue tickets immediately. */
export async function purchase(user: { id: string }, eventId: string, input: z.infer<typeof purchaseSchema>) {
  const event = await getEventEntity(eventId);
  if (event.startsAt.getTime() <= Date.now()) throw badRequest('This event has already started');
  if (event.ticketsSold + input.quantity > event.capacity)
    throw conflict(`Only ${Math.max(0, event.capacity - event.ticketsSold)} ticket(s) left for this event`);

  const buyer = await AppDataSource.getRepository(User).findOneBy({ id: user.id });
  if (!buyer) throw notFound('User not found');

  const amountKobo = event.priceKobo * input.quantity;
  const isFree = amountKobo === 0;
  const reference = `${isFree ? 'FREE' : 'EVF'}-${crypto.randomBytes(8).toString('hex')}`;
  const payment = await payments().save(
    payments().create({ reference, userId: buyer.id, eventId, quantity: input.quantity, amountKobo, currency: event.currency, status: 'pending' }),
  );

  if (isFree) {
    const result = await fulfil(reference);
    if (!result.fulfilledNow) {
      // Lost the race for the last ticket(s). Nothing was charged, so just mark the attempt failed.
      await payments().update({ id: payment.id }, { status: 'failed' });
      throw conflict('Sorry, this event just sold out');
    }
    return { payment: toPaymentDTO(result.payment), tickets: result.tickets.map((t) => toTicketDTO(t, event)) };
  }

  const init = await paystack.initializeTransaction({
    email: buyer.email,
    amountKobo,
    reference,
    callbackUrl: input.callbackUrl ?? `${env.appUrl}/api/payments/callback`,
    metadata: { eventId, userId: buyer.id, quantity: input.quantity },
  });
  payment.authorizationUrl = init.authorization_url;
  payment.accessCode = init.access_code;
  await payments().save(payment);
  return { payment: toPaymentDTO(payment), authorizationUrl: init.authorization_url, accessCode: init.access_code, reference };
}

/**
 * Marks a payment as paid and issues its tickets. Idempotent: the webhook and the
 * browser callback can both call it and only the first one does the work.
 */
export async function fulfil(reference: string, paid?: { amount?: number; channel?: string; paidAt?: string | null }) {
  const payment = await payments().findOneBy({ reference });
  if (!payment) throw notFound('Payment not found');
  if (payment.status !== 'pending') return { payment, tickets: await tickets().findBy({ paymentId: payment.id }), fulfilledNow: false };

  if (paid?.amount !== undefined && paid.amount !== payment.amountKobo) {
    await payments().update({ id: payment.id }, { status: 'failed' });
    throw badRequest('Paid amount does not match the order amount');
  }

  const result = await AppDataSource.transaction(async (m) => {
    // Claim the payment: only one caller flips pending -> success.
    const claim = await m.update(Payment, { id: payment.id, status: 'pending' }, {
      status: 'success',
      channel: paid?.channel ?? null,
      paidAt: paid?.paidAt ? new Date(paid.paidAt) : new Date(),
    });
    if (!claim.affected) return { claimed: false, soldOut: false, issued: [] as Ticket[] };

    // Reserve capacity atomically; the WHERE clause stops overselling under concurrency.
    const reserved = await m
      .createQueryBuilder()
      .update(Event)
      .set({ ticketsSold: () => `"ticketsSold" + ${Number(payment.quantity)}` })
      .where('id = :id AND "ticketsSold" + :q <= capacity', { id: payment.eventId, q: payment.quantity })
      .execute();
    if (!reserved.affected) {
      await m.update(Payment, { id: payment.id }, { status: 'refund_required' });
      return { claimed: true, soldOut: true, issued: [] as Ticket[] };
    }

    const issued = await m.save(
      Array.from({ length: payment.quantity }, () => m.create(Ticket, { eventId: payment.eventId, userId: payment.userId, paymentId: payment.id, status: 'valid' })),
    );
    return { claimed: true, soldOut: false, issued };
  });

  const fresh = (await payments().findOneBy({ id: payment.id })) as Payment;
  if (!result.claimed) return { payment: fresh, tickets: await tickets().findBy({ paymentId: payment.id }), fulfilledNow: false };

  const event = await AppDataSource.getRepository(Event).findOneBy({ id: payment.eventId });
  if (event) {
    await invalidateEventCaches(event);
    if (!result.soldOut) await createCreatorRemindersFor(payment.userId, event);
  }
  return { payment: fresh, tickets: result.issued, fulfilledNow: !result.soldOut };
}

/** Asks Paystack for the truth about a payment and updates our records accordingly. */
export async function verifyPayment(reference: string, requester?: { id: string; role: string }) {
  const payment = await payments().findOneBy({ reference });
  if (!payment) throw notFound('Payment not found');
  if (requester && payment.userId !== requester.id) {
    const event = await AppDataSource.getRepository(Event).findOneBy({ id: payment.eventId });
    if (!event || event.creatorId !== requester.id) throw forbidden();
  }
  if (payment.status === 'pending') {
    const remote = await paystack.verifyTransaction(reference);
    if (remote.status === 'success') {
      await fulfil(reference, { amount: remote.amount, channel: remote.channel, paidAt: remote.paid_at });
    } else if (['failed', 'abandoned', 'reversed'].includes(remote.status)) {
      await payments().update({ id: payment.id, status: 'pending' }, { status: 'failed' });
    }
  }
  const fresh = (await payments().findOneBy({ id: payment.id })) as Payment;
  const issued = await tickets().findBy({ paymentId: payment.id });
  return { payment: toPaymentDTO(fresh), tickets: issued.map((t) => toTicketDTO(t)) };
}

/** Processes a (signature-verified) Paystack webhook payload. */
export async function handleWebhook(body: { event?: string; data?: { reference?: string; amount?: number; channel?: string; paid_at?: string } }) {
  const ref = body.data?.reference;
  if (!ref) return;
  const known = await payments().existsBy({ reference: ref });
  if (!known) return; // not one of ours
  if (body.event === 'charge.success') {
    try {
      await fulfil(ref, { amount: body.data?.amount, channel: body.data?.channel, paidAt: body.data?.paid_at });
    } catch (e) {
      console.error('[webhook] fulfil failed', ref, (e as Error).message);
    }
  }
}

export async function listMyTickets(userId: string) {
  const rows = await tickets().find({ where: { userId }, order: { createdAt: 'DESC' } });
  const events = rows.length ? await AppDataSource.getRepository(Event).findBy({ id: In([...new Set(rows.map((t) => t.eventId))]) }) : [];
  const byId = new Map(events.map((e) => [e.id, e]));
  return rows.map((t) => toTicketDTO(t, byId.get(t.eventId)));
}

/** Loads a ticket the caller may see: its owner or the creator of its event. */
export async function getTicketFor(user: { id: string }, ticketId: string, ownerOnly = false) {
  const ticket = await tickets().findOneBy({ id: ticketId });
  if (!ticket) throw notFound('Ticket not found');
  const event = await AppDataSource.getRepository(Event).findOneBy({ id: ticket.eventId });
  const isOwner = ticket.userId === user.id;
  const isCreator = event?.creatorId === user.id;
  if (!(isOwner || (!ownerOnly && isCreator))) throw forbidden();
  return { ticket, event: event as Event };
}

/**
 * Door check-in: validates the QR payload's signature, confirms the ticket belongs to one
 * of the scanning creator's events, and atomically flips it from valid to used.
 */
export async function scanTicket(creatorId: string, code: string) {
  const ticketId = parseQrPayload(code.trim());
  if (!ticketId) throw badRequest('Invalid QR code');
  const ticket = await tickets().findOneBy({ id: ticketId });
  if (!ticket) throw notFound('Ticket not found');
  const event = await AppDataSource.getRepository(Event).findOneBy({ id: ticket.eventId });
  if (!event || event.creatorId !== creatorId) throw forbidden('This ticket is not for one of your events');

  const holder = await AppDataSource.getRepository(User).findOneBy({ id: ticket.userId });
  const info = { ticketId: ticket.id, event: { id: event.id, title: event.title }, holder: holder ? { name: holder.name, email: holder.email } : null };

  const claim = await tickets().update({ id: ticket.id, status: 'valid' }, { status: 'used', scannedAt: new Date() });
  if (!claim.affected) {
    const current = await tickets().findOneBy({ id: ticket.id });
    throw conflict('Ticket has already been used', { ...info, scannedAt: current?.scannedAt });
  }
  await invalidateEventCaches(event);
  return { valid: true, ...info, scannedAt: new Date() };
}
