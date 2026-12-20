import cors from 'cors';
import express, { Request, Response } from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env';
import { openApiSpec } from './docs/openapi';
import { errorHandler, notFoundHandler } from './middleware/error';
import { globalLimiter } from './middleware/rateLimit';
import { isValidWebhookSignature } from './services/paystack.service';
import * as share from './services/share.service';
import * as tickets from './services/ticket.service';
import { analyticsRouter, remindersRouter } from './routes/misc.routes';
import { authRouter } from './routes/auth.routes';
import { eventsRouter } from './routes/events.routes';
import { paymentsRouter, ticketsRouter } from './routes/tickets.routes';
import { notFound } from './utils/errors';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1); // correct client IPs for rate limiting behind a load balancer
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cors());
  if (!env.isTest) app.use(morgan('tiny'));

  // Keep the raw bytes: Paystack's webhook signature is computed over them.
  app.use(express.json({ limit: '100kb', verify: (req, _res, buf) => ((req as Request).rawBody = buf) }));

  app.get('/health', (_req, res) => res.json({ status: 'ok', uptime: process.uptime() }));
  app.get('/', (_req, res) => res.json({ name: 'Eventful API', docs: `${env.appUrl}/api/docs` }));

  // Webhook is called by Paystack, so it sits outside the per-client rate limiter and uses signature auth.
  app.post('/api/payments/webhook', async (req: Request, res: Response) => {
    if (!isValidWebhookSignature(req.rawBody, req.header('x-paystack-signature'))) return res.status(401).json({ error: 'Invalid signature' });
    await tickets.handleWebhook(req.body);
    res.sendStatus(200); // always ack quickly so Paystack does not keep retrying
  });

  // API documentation
  app.get('/api/docs.json', (_req, res) => res.json(openApiSpec));
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec, { customSiteTitle: 'Eventful API' }));

  // Public, preview-friendly page for social sharing (Open Graph tags)
  app.get('/share/events/:id', async (req, res) => {
    if (!/^[0-9a-f-]{36}$/i.test(String(req.params.id))) throw notFound('Event not found');
    res.type('html').send(await share.sharePageHtml(String(req.params.id)));
  });

  app.use('/api', globalLimiter);
  app.use('/api/auth', authRouter);
  app.use('/api/events', eventsRouter);
  app.use('/api/tickets', ticketsRouter);
  app.use('/api/payments', paymentsRouter);
  app.use('/api/analytics', analyticsRouter);
  app.use('/api/reminders', remindersRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
