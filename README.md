# Eventful

Event ticketing API: creators publish events, eventees buy tickets with **Paystack**, receive **signed QR-code tickets**, get **reminders**, and creators see **analytics** and **payments**.

Built with Node.js, TypeScript, Express, TypeORM (SQLite for dev/test, Postgres in production)

- **Interactive API docs (Swagger UI):** `/api/docs`
- **OpenAPI JSON:** `/api/docs.json` (also `docs/openapi.json`, importable into Postman: *Import → File*)

## Features → where they live

| Requirement | Implementation |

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

```bash
git clone <your-repo-url> eventful && cd eventful
npm install
cp .env.example .env
npm run dev                 # http://localhost:3000  ·  docs at /api/docs
```

By default it uses a local SQLite file, an in-memory cache, and logs reminder emails to the console, so no other services are needed.

### With Postgres + Redis (Docker)

```bash
docker compose up --build    # API on :3000, Postgres, Redis
```

### Scripts

| Command | What it does |

| `npm run dev` | Start with auto-reload |
| `npm run build && npm start` | Compile to `dist/` and run |
| `npm test` | Run all tests |
| `npm run typecheck` | Type-check without emitting |
| `npm run docs:export` | Regenerate `docs/openapi.json` for Postman |

## Deployment

A `Dockerfile` and `render.yaml` (Render blueprint: web service + Postgres) are included. Any host that runs Docker or Node works: set the environment variables above, `DB_TYPE=postgres`, `DATABASE_URL`, and (for multi-instance) `REDIS_URL`. Health check: `GET /health`.
