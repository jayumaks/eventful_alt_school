import { Router } from 'express';
import { authenticate, me, requireRole } from '../middleware/auth';
import { uuidParam } from '../middleware/params';
import { scanLimiter } from '../middleware/rateLimit';
import * as analytics from '../services/analytics.service';
import * as qr from '../services/qr.service';
import * as tickets from '../services/ticket.service';
import { badRequest } from '../utils/errors';

export const ticketsRouter = Router();
ticketsRouter.param('id', uuidParam);

ticketsRouter.get('/mine', authenticate, async (req, res) => {
  res.json({ data: await tickets.listMyTickets(me(req).id) });
});

/** Creator scans a QR code at the door. */
ticketsRouter.post('/verify', authenticate, requireRole('creator'), scanLimiter, async (req, res) => {
  const { code } = tickets.scanSchema.parse(req.body);
  res.json(await tickets.scanTicket(me(req).id, code));
});

ticketsRouter.get('/:id', authenticate, async (req, res) => {
  const { ticket, event } = await tickets.getTicketFor(me(req), String(req.params.id));
  res.json({ ticket: tickets.toTicketDTO(ticket, event) });
});

/** The ticket holder's QR code. `?format=png` (default) returns an image, `?format=dataurl` returns JSON. */
ticketsRouter.get('/:id/qr', authenticate, async (req, res) => {
  const { ticket } = await tickets.getTicketFor(me(req), String(req.params.id), true);
  const format = String(req.query.format ?? 'png');
  if (format === 'dataurl') return res.json({ ticketId: ticket.id, status: ticket.status, dataUrl: await qr.qrDataUrl(ticket.id) });
  if (format !== 'png') throw badRequest('format must be "png" or "dataurl"');
  res.type('png').set('Cache-Control', 'private, max-age=3600').send(await qr.qrPng(ticket.id));
});

// ------------------------------------------------------------------------------------
export const paymentsRouter = Router();

/** Payments across all of the creator's events. */
paymentsRouter.get('/', authenticate, requireRole('creator'), async (req, res) => {
  res.json(await analytics.creatorPayments(me(req).id, analytics.paymentListSchema.parse(req.query)));
});

paymentsRouter.get('/mine', authenticate, async (req, res) => {
  res.json({ data: await analytics.myPayments(me(req).id) });
});

/** Browser lands here after Paystack checkout (?reference=...). It verifies with Paystack, so it needs no login. */
paymentsRouter.get('/callback', async (req, res) => {
  const reference = String(req.query.reference ?? req.query.trxref ?? '');
  if (!reference) throw badRequest('reference is required');
  res.json(await tickets.verifyPayment(reference));
});

paymentsRouter.get('/verify/:reference', authenticate, async (req, res) => {
  res.json(await tickets.verifyPayment(String(req.params.reference), me(req)));
});
