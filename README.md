# Eventful

Event ticketing API: creators publish events, eventees buy tickets with **Paystack**, receive **signed QR-code tickets**, get **reminders**, and creators see **analytics** and **payments**.

Built with Node.js, TypeScript, Express, TypeORM (SQLite for dev/test, Postgres in production), optional Redis cache, Zod validation, Jest + Supertest.

- **Interactive API docs (Swagger UI):** `/api/docs`
- **OpenAPI JSON:** `/api/docs.json` (also `docs/openapi.json`, importable into Postman: *Import → File*)

## Features → where they live

| Requirement | Implementation |
|---|---|
| Auth & roles | JWT (`/api/auth/*`). Roles `creator` / `eventee`, enforced by `requireRole` and ownership checks. Creators: `GET /api/events/mine`, `/events/:id/attendees`. Eventees: `GET /api/events` (browse/filter/search), buy tickets, `GET /api/tickets/mine`. |
| QR codes | After payment, one ticket per seat is issued. `GET /api/tickets/:id/qr` returns a PNG (or `?format=dataurl`). The QR encodes `ticketId.HMAC-signature`, so forged codes are rejected without a DB hit. Creators scan with `POST /api/tickets/verify`; each ticket works once. |
| Shareability | `GET /api/events/:id/share` returns ready links for X/Twitter, Facebook, LinkedIn, WhatsApp, Telegram, Reddit, email. The shared URL `/share/events/:id` is a public page with Open Graph + Twitter Card tags so social platforms render a preview. |
| Notifications | Creators set reminders when creating/updating an event (`reminders: [{amount:1,unit:"weeks"},{amount:1,unit:"days"}]`); they are applied to every ticket holder automatically. Eventees add their own (`POST /api/events/:id/reminders` - `offsetMinutes` or `amount`+`unit`, one or many). A scheduler runs every minute and emails due reminders (SMTP, or console log when SMTP is unset). Moving an event re-times everything. |
| Analytics | `GET /api/analytics/overview` (all-time attendees, tickets sold, check-ins, revenue + per-event table) and `GET /api/analytics/events/:id` (tickets sold, unique buyers, scanned tickets/attendees, check-in rate, payment status counts). |
| Payments | Paystack Initialize → checkout → webhook (`charge.success`, HMAC-SHA512 verified) and/or `GET /api/payments/verify/:reference`. Fulfilment is idempotent and checks the paid amount. Creators list payments with payer details at `GET /api/payments`. Free events skip Paystack. |
| Cache layer | `src/cache/cache.ts`: Redis when `REDIS_URL` is set, otherwise an in-memory cache. Event reads, event lists and analytics are cached; writes invalidate via version counters. |
| Rate limiting | Global API limiter, strict limiter on register/login, purchase limiter, scan limiter (`src/middleware/rateLimit.ts`). |
| Tests | `npm test` - unit tests (QR signing, reminder maths, cache, webhook signature) and integration tests (full purchase → QR → scan → analytics flow with Paystack mocked, reminders, sharing, rate limiting, overselling under concurrency). |

## Run locally

Requirements: Node 18+.

```bash
git clone <your-repo-url> eventful && cd eventful
npm install
cp .env.example .env        # set JWT_SECRET, QR_SECRET and PAYSTACK_SECRET_KEY (a Paystack *test* key)
npm run dev                 # http://localhost:3000  ·  docs at /api/docs
```

By default it uses a local SQLite file, an in-memory cache, and logs reminder emails to the console, so no other services are needed.

### With Postgres + Redis (Docker)

```bash
docker compose up --build    # API on :3000, Postgres, Redis
```

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start with auto-reload |
| `npm run build && npm start` | Compile to `dist/` and run |
| `npm test` | Run all tests |
| `npm run typecheck` | Type-check without emitting |
| `npm run docs:export` | Regenerate `docs/openapi.json` for Postman |

## Configuration

See `.env.example`. The important ones:

| Variable | Purpose |
|---|---|
| `APP_URL` | Public base URL (share links, Paystack callback) |
| `DB_TYPE` / `DATABASE_URL` | `sqlite` (default) or `postgres` |
| `REDIS_URL` | Enables the Redis cache (needed if you run more than one instance) |
| `JWT_SECRET`, `QR_SECRET` | Required in production |
| `PAYSTACK_SECRET_KEY` | Paystack secret key (use `sk_test_...` for testing) |
| `SMTP_*`, `MAIL_FROM` | Reminder emails |
| `ENABLE_SCHEDULER` | Set `false` on extra instances if you only want one to send reminders |

### Paystack setup

1. Create a Paystack account and copy your **test secret key** into `PAYSTACK_SECRET_KEY`.
2. In the Paystack dashboard → *Settings → API Keys & Webhooks*, set the **Webhook URL** to `https://<your-host>/api/payments/webhook`.
3. Checkout redirects the buyer to `https://<your-host>/api/payments/callback?reference=...`, which verifies the payment with Paystack. Pass `callbackUrl` when buying to send buyers to your own frontend instead (then call `GET /api/payments/verify/:reference`).

## Typical flow

```text
POST /api/auth/register   {role:"creator"}            → token
POST /api/events          {title, venue, startsAt, price, capacity, reminders:[{amount:1,unit:"days"}]}
POST /api/auth/register   {role:"eventee"}            → token
GET  /api/events                                      → browse
POST /api/events/:id/tickets {quantity:2}             → authorizationUrl (pay on Paystack)
        ↳ webhook / callback fulfils the payment → tickets + reminders created
GET  /api/tickets/mine                                → tickets
GET  /api/tickets/:id/qr                              → QR image
POST /api/tickets/verify  {code:"<decoded QR text>"}  → creator scans at the door
GET  /api/analytics/events/:id                        → sold / buyers / scanned
GET  /api/payments                                    → payment details
```

## Project layout

```text
src/
  app.ts, server.ts        Express app, bootstrap + reminder scheduler
  config/                  env + TypeORM data source
  entities/                User, Event, Payment, Ticket, Reminder
  cache/                   Redis / in-memory cache + cache-aside helper
  middleware/              auth, rate limits, error handling
  services/                business logic (auth, events, tickets/payments, paystack, qr, reminders, analytics, share)
  routes/                  thin HTTP layer
  docs/openapi.ts          Swagger/OpenAPI spec
tests/                     unit/ and integration/
```

## Design notes

- **Money** is stored in kobo (integers); the API accepts/returns Naira.
- **No overselling:** capacity is reserved with an atomic conditional `UPDATE` inside the payment-fulfilment transaction. If an event sells out between checkout and payment, the payment is marked `refund_required` for a manual refund.
- **Idempotent fulfilment:** the webhook and the callback may both fire; only the first flips `pending → success` and issues tickets.
- **Schema** is created with TypeORM `synchronize` for simplicity; use migrations before running a long-lived production database.
- A creator can only scan tickets for their own events; scanned tickets cannot be reused.

## Deployment

A `Dockerfile` and `render.yaml` (Render blueprint: web service + Postgres) are included. Any host that runs Docker or Node works: set the environment variables above, `DB_TYPE=postgres`, `DATABASE_URL`, and (for multi-instance) `REDIS_URL`. Health check: `GET /health`.
