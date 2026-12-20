import { Router } from 'express';
import { authenticate, me, requireRole } from '../middleware/auth';
import { uuidParam } from '../middleware/params';
import * as analytics from '../services/analytics.service';
import * as reminders from '../services/reminder.service';

export const analyticsRouter = Router();
analyticsRouter.param('id', uuidParam);

analyticsRouter.get('/overview', authenticate, requireRole('creator'), async (req, res) => {
  res.json(await analytics.creatorOverview(me(req).id));
});

analyticsRouter.get('/events/:id', authenticate, requireRole('creator'), async (req, res) => {
  res.json(await analytics.eventAnalytics(me(req).id, String(req.params.id)));
});

// ------------------------------------------------------------------------------------
export const remindersRouter = Router();
remindersRouter.param('id', uuidParam);

remindersRouter.get('/', authenticate, async (req, res) => {
  const eventId = typeof req.query.eventId === 'string' ? req.query.eventId : undefined;
  res.json({ data: await reminders.listUserReminders(me(req).id, eventId) });
});

remindersRouter.delete('/:id', authenticate, async (req, res) => {
  await reminders.deleteUserReminder(me(req).id, String(req.params.id));
  res.status(204).end();
});
