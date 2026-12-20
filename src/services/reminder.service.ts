import { In, IsNull, LessThanOrEqual, MoreThan } from 'typeorm';
import { z } from 'zod';
import { AppDataSource } from '../config/database';
import { Event } from '../entities/Event';
import { Reminder } from '../entities/Reminder';
import { Ticket } from '../entities/Ticket';
import { User } from '../entities/User';
import { notFound } from '../utils/errors';
import { badRequest } from '../utils/errors';
import { describeOffset, remindAtFor, reminderSpecSchema, specToMinutes } from '../utils/time';
import { sendMail } from './notification.service';

export const userReminderSchema = reminderSpecSchema;
export const bulkUserReminderSchema = z.object({ reminders: z.array(reminderSpecSchema).min(1).max(10) });

const repo = () => AppDataSource.getRepository(Reminder);

/** Creates the creator-defined reminders for one eventee (called when they buy a ticket). */
export async function createCreatorRemindersFor(userId: string, event: Event): Promise<void> {
  const now = Date.now();
  for (const offset of event.reminderOffsetsMinutes) {
    const remindAt = remindAtFor(event.startsAt, offset);
    if (remindAt.getTime() <= now) continue; // too late to be useful
    const exists = await repo().existsBy({ userId, eventId: event.id, offsetMinutes: offset });
    if (!exists) await repo().save(repo().create({ userId, eventId: event.id, offsetMinutes: offset, remindAt, source: 'creator', sentAt: null }));
  }
}

/**
 * Called when a creator changes the start time or reminder list of an event.
 * Unsent creator reminders are rebuilt for everyone holding a ticket; reminders
 * the eventees set themselves are only re-timed to follow the new start time.
 */
export async function resyncEventReminders(event: Event): Promise<void> {
  await repo().delete({ eventId: event.id, source: 'creator', sentAt: IsNull() });
  const holders = await AppDataSource.getRepository(Ticket)
    .createQueryBuilder('t')
    .select('DISTINCT t.userId', 'userId')
    .where('t.eventId = :id', { id: event.id })
    .getRawMany<{ userId: string }>();
  for (const h of holders) await createCreatorRemindersFor(h.userId, event);

  const own = await repo().find({ where: { eventId: event.id, source: 'user', sentAt: IsNull() } });
  for (const r of own) {
    r.remindAt = remindAtFor(event.startsAt, r.offsetMinutes);
    await repo().save(r);
  }
}

export async function addUserReminder(userId: string, eventId: string, spec: z.infer<typeof reminderSpecSchema>) {
  const event = await AppDataSource.getRepository(Event).findOneBy({ id: eventId });
  if (!event) throw notFound('Event not found');
  const offsetMinutes = specToMinutes(spec);
  const remindAt = remindAtFor(event.startsAt, offsetMinutes);
  if (remindAt.getTime() <= Date.now()) throw badRequest('That reminder time has already passed');

  const existing = await repo().findOneBy({ userId, eventId, offsetMinutes });
  if (existing) return toDTO(existing, event); // idempotent
  const saved = await repo().save(repo().create({ userId, eventId, offsetMinutes, remindAt, source: 'user', sentAt: null }));
  return toDTO(saved, event);
}

export async function listUserReminders(userId: string, eventId?: string) {
  const reminders = await repo().find({ where: { userId, ...(eventId ? { eventId } : {}) }, order: { remindAt: 'ASC' } });
  const events = reminders.length
    ? await AppDataSource.getRepository(Event).findBy({ id: In([...new Set(reminders.map((r) => r.eventId))]) })
    : [];
  const byId = new Map(events.map((e) => [e.id, e]));
  return reminders.map((r) => toDTO(r, byId.get(r.eventId)));
}

export async function deleteUserReminder(userId: string, id: string) {
  const res = await repo().delete({ id, userId });
  if (!res.affected) throw notFound('Reminder not found');
}

function toDTO(r: Reminder, event?: Event) {
  return {
    id: r.id,
    eventId: r.eventId,
    eventTitle: event?.title,
    offsetMinutes: r.offsetMinutes,
    leadTime: describeOffset(r.offsetMinutes),
    remindAt: r.remindAt,
    source: r.source,
    sent: r.sentAt !== null,
  };
}

/**
 * Sends every reminder that is due. Safe to run on several instances at once:
 * each reminder is "claimed" with a conditional UPDATE before the email goes out.
 */
export async function processDueReminders(now = new Date(), batch = 200): Promise<number> {
  const due = await repo().find({ where: { sentAt: IsNull(), remindAt: LessThanOrEqual(now) }, take: batch, order: { remindAt: 'ASC' } });
  let sent = 0;
  for (const r of due) {
    const claim = await repo().update({ id: r.id, sentAt: IsNull() }, { sentAt: new Date() });
    if (!claim.affected) continue; // another worker got it
    try {
      const [user, event] = await Promise.all([
        AppDataSource.getRepository(User).findOneBy({ id: r.userId }),
        AppDataSource.getRepository(Event).findOneBy({ id: r.eventId }),
      ]);
      if (!user || !event || event.startsAt <= now) continue; // event deleted or already started
      await sendMail({
        to: user.email,
        subject: `Reminder: ${event.title} starts in ${describeOffset(r.offsetMinutes)}`,
        text: `Hi ${user.name},\n\n"${event.title}" at ${event.venue} starts on ${event.startsAt.toUTCString()}.\n\nSee you there!\n— Eventful`,
      });
      sent++;
    } catch (err) {
      console.error('[reminders] failed to send', r.id, (err as Error).message);
      await repo().update({ id: r.id }, { sentAt: null }); // retry on the next tick
    }
  }
  return sent;
}

export async function futureReminderCount(): Promise<number> {
  return repo().countBy({ sentAt: IsNull(), remindAt: MoreThan(new Date()) });
}
