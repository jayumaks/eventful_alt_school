import { Router } from 'express';
import { authenticate, me, requireRole } from '../middleware/auth';
import { uuidParam } from '../middleware/params';
import { purchaseLimiter } from '../middleware/rateLimit';
import * as events from '../services/event.service';
import * as reminders from '../services/reminder.service';
import * as share from '../services/share.service';
import * as tickets from '../services/ticket.service';

export const eventsRouter = Router();
eventsRouter.param('id', uuidParam);

// ---- Discovery (any logged-in user) -------------------------------------------------
eventsRouter.get('/', authenticate, async (req, res) => {
  res.json(await events.listEvents(events.listEventsSchema.parse(req.query)));
});

// ---- Creator: their own events ------------------------------------------------------
eventsRouter.get('/mine', authenticate, requireRole('creator'), async (req, res) => {
  res.json({ data: await events.listCreatorEvents(me(req).id) });
});

eventsRouter.post('/', authenticate, requireRole('creator'), async (req, res) => {
  const event = await events.createEvent(me(req).id, events.createEventSchema.parse(req.body));
  res.status(201).json({ event });
});

eventsRouter.get('/:id', authenticate, async (req, res) => {
  res.json({ event: await events.getEvent(String(req.params.id)) });
});

eventsRouter.patch('/:id', authenticate, requireRole('creator'), async (req, res) => {
  const event = await events.updateEvent(me(req).id, String(req.params.id), events.updateEventSchema.parse(req.body));
  res.json({ event });
});

eventsRouter.delete('/:id', authenticate, requireRole('creator'), async (req, res) => {
  await events.deleteEvent(me(req).id, String(req.params.id));
  res.status(204).end();
});

eventsRouter.get('/:id/attendees', authenticate, requireRole('creator'), async (req, res) => {
  res.json({ data: await events.listAttendees(me(req).id, String(req.params.id)) });
});

// ---- Sharing (public so links can be previewed anywhere) ------------------------------
eventsRouter.get('/:id/share', async (req, res) => {
  res.json(await share.shareLinks(String(req.params.id)));
});

// ---- Eventee: buy tickets -------------------------------------------------------------
eventsRouter.post('/:id/tickets', authenticate, requireRole('eventee'), purchaseLimiter, async (req, res) => {
  const result = await tickets.purchase(me(req), String(req.params.id), tickets.purchaseSchema.parse(req.body ?? {}));
  res.status(201).json(result);
});

// ---- Eventee: own reminders for an event ---------------------------------------------
eventsRouter.post('/:id/reminders', authenticate, async (req, res) => {
  const body = req.body ?? {};
  const eventId = String(req.params.id);
  if (Array.isArray(body.reminders)) {
    const { reminders: specs } = reminders.bulkUserReminderSchema.parse(body);
    const created = [];
    for (const spec of specs) created.push(await reminders.addUserReminder(me(req).id, eventId, spec));
    return res.status(201).json({ data: created });
  }
  res.status(201).json({ reminder: await reminders.addUserReminder(me(req).id, eventId, reminders.userReminderSchema.parse(body)) });
});

eventsRouter.get('/:id/reminders', authenticate, async (req, res) => {
  res.json({ data: await reminders.listUserReminders(me(req).id, String(req.params.id)) });
});
