import 'reflect-metadata';
import { AppDataSource } from '../../src/config/database';
import { Event } from '../../src/entities/Event';
import { Reminder } from '../../src/entities/Reminder';
import * as paystack from '../../src/services/paystack.service';
import { processDueReminders } from '../../src/services/reminder.service';
import * as mail from '../../src/services/notification.service';
import { buildQrPayload } from '../../src/services/qr.service';
import { api, createEvent, inDays, inMinutes, registerUser, sendWebhook } from './helpers';

let creator: Awaited<ReturnType<typeof registerUser>>;
let otherCreator: Awaited<ReturnType<typeof registerUser>>;
let alice: Awaited<ReturnType<typeof registerUser>>;
let bob: Awaited<ReturnType<typeof registerUser>>;

beforeAll(async () => {
  await AppDataSource.initialize();
  creator = await registerUser('creator');
  otherCreator = await registerUser('creator');
  alice = await registerUser('eventee', 'alice');
  bob = await registerUser('eventee', 'bob');
});
afterAll(() => AppDataSource.destroy());

const initSpy = () =>
  jest.spyOn(paystack, 'initializeTransaction').mockImplementation(async (p) => ({
    authorization_url: `https://checkout.paystack.test/${p.reference}`,
    access_code: 'ac_123',
    reference: p.reference,
  }));

describe('authentication & authorization', () => {
  it('rejects duplicate emails, bad logins and anonymous access', async () => {
    const dup = await api().post('/api/auth/register').send({ name: 'x y', email: creator.email, password: 'password123', role: 'creator' });
    expect(dup.status).toBe(409);
    expect((await api().post('/api/auth/login').send({ email: creator.email, password: 'wrong-password' })).status).toBe(401);
    expect((await api().get('/api/events')).status).toBe(401);
    expect((await api().get('/api/events').set('Authorization', 'Bearer nope')).status).toBe(401);
  });

  it('logs in and returns the current user', async () => {
    const login = await api().post('/api/auth/login').send({ email: alice.email, password: 'password123' });
    expect(login.status).toBe(200);
    const me = await api().get('/api/auth/me').set('Authorization', `Bearer ${login.body.token}`);
    expect(me.body.user).toMatchObject({ email: alice.email, role: 'eventee' });
    expect(me.body.user.passwordHash).toBeUndefined();
  });

  it('keeps creator and eventee abilities separate', async () => {
    const body = { title: 'Nope', description: 'x', venue: 'Somewhere', startsAt: inDays(5), price: 0, capacity: 5 };
    expect((await api().post('/api/events').set(alice.auth).send(body)).status).toBe(403);
    expect((await api().get('/api/analytics/overview').set(alice.auth)).status).toBe(403);
    const ev = await createEvent(creator);
    expect((await api().post(`/api/events/${ev.id}/tickets`).set(creator.auth).send({})).status).toBe(403);
    expect((await api().patch(`/api/events/${ev.id}`).set(otherCreator.auth).send({ title: 'Hijacked' })).status).toBe(403);
    expect((await api().delete(`/api/events/${ev.id}`).set(otherCreator.auth)).status).toBe(403);
  });

  it('validates event input', async () => {
    const res = await api().post('/api/events').set(creator.auth).send({ title: 'x', startsAt: 'yesterday' });
    expect(res.status).toBe(400);
    expect(res.body.details.length).toBeGreaterThan(0);
    const past = await api().post('/api/events').set(creator.auth).send({ title: 'Past', description: 'x', venue: 'Here', startsAt: '2020-01-01T00:00:00Z', price: 0, capacity: 1 });
    expect(past.status).toBe(400);
  });
});

describe('events: discovery, caching, management', () => {
  it('lets eventees browse and filter, and creators see their own events', async () => {
    const ev = await createEvent(creator, { title: 'Jazz in the Park', category: 'concert' });
    await createEvent(otherCreator, { title: 'Stage Play', category: 'theater' });

    const all = await api().get('/api/events').set(alice.auth);
    expect(all.body.data.some((e: any) => e.id === ev.id)).toBe(true);
    const theater = await api().get('/api/events?category=theater').set(alice.auth);
    expect(theater.body.data.every((e: any) => e.category === 'theater')).toBe(true);
    const search = await api().get('/api/events?q=jazz').set(alice.auth);
    expect(search.body.data.map((e: any) => e.title)).toContain('Jazz in the Park');

    const mine = await api().get('/api/events/mine').set(creator.auth);
    expect(mine.body.data.every((e: any) => e.creatorId === creator.id)).toBe(true);
  });

  it('serves repeat reads from the cache and invalidates on update', async () => {
    const ev = await createEvent(creator);
    const spy = jest.spyOn(AppDataSource.getRepository(Event), 'findOneBy');
    await api().get(`/api/events/${ev.id}`).set(alice.auth);
    await api().get(`/api/events/${ev.id}`).set(alice.auth);
    await api().get(`/api/events/${ev.id}`).set(alice.auth);
    expect(spy).toHaveBeenCalledTimes(1); // 1 DB hit for 3 requests

    const upd = await api().patch(`/api/events/${ev.id}`).set(creator.auth).send({ title: 'Renamed' });
    expect(upd.status).toBe(200);
    const after = await api().get(`/api/events/${ev.id}`).set(alice.auth);
    expect(after.body.event.title).toBe('Renamed');
    spy.mockRestore();
  });

  it('returns 404 for unknown or malformed ids', async () => {
    expect((await api().get('/api/events/not-a-uuid').set(alice.auth)).status).toBe(404);
    expect((await api().get('/api/events/00000000-0000-4000-8000-000000000000').set(alice.auth)).status).toBe(404);
  });

  it('deletes an event only while no tickets are sold', async () => {
    const ev = await createEvent(creator, { price: 0 });
    await api().post(`/api/events/${ev.id}/tickets`).set(alice.auth).send({});
    expect((await api().delete(`/api/events/${ev.id}`).set(creator.auth)).status).toBe(409);
    const empty = await createEvent(creator);
    expect((await api().delete(`/api/events/${empty.id}`).set(creator.auth)).status).toBe(204);
  });
});

describe('purchase → Paystack → QR → scan → analytics', () => {
  let event: { id: string };
  let reference: string;
  let ticketIds: string[];

  const ticketsFor = async (u: { auth: Record<string, string> }) =>
    (await api().get('/api/tickets/mine').set(u.auth)).body.data.filter((t: any) => t.eventId === event.id);

  beforeAll(async () => {
    event = await createEvent(creator, { price: 5000, capacity: 4 });
  });

  it('starts a Paystack checkout for a paid event', async () => {
    const spy = initSpy();
    const res = await api().post(`/api/events/${event.id}/tickets`).set(alice.auth).send({ quantity: 2 });
    expect(res.status).toBe(201);
    expect(res.body.authorizationUrl).toContain('checkout.paystack.test');
    expect(res.body.payment).toMatchObject({ status: 'pending', quantity: 2, amount: 10000 });
    expect(spy.mock.calls[0][0]).toMatchObject({ amountKobo: 1_000_000, email: alice.email });
    reference = res.body.reference;
    expect(await ticketsFor(alice)).toHaveLength(0); // no tickets until paid
    spy.mockRestore();
  });

  it('rejects webhooks with a bad signature', async () => {
    const res = await sendWebhook(reference, 1_000_000, 'wrong-secret');
    expect(res.status).toBe(401);
  });

  it('issues tickets once the signed webhook arrives, and is idempotent', async () => {
    expect((await sendWebhook(reference, 1_000_000)).status).toBe(200);
    expect((await sendWebhook(reference, 1_000_000)).status).toBe(200); // Paystack retries

    const mine = await ticketsFor(alice);
    expect(mine).toHaveLength(2);
    ticketIds = mine.map((t: any) => t.id);
    const ev = await api().get(`/api/events/${event.id}`).set(alice.auth);
    expect(ev.body.event).toMatchObject({ ticketsSold: 2, ticketsRemaining: 2 });
  });

  it('creates the creator-defined reminders for the buyer automatically', async () => {
    const res = await api().get(`/api/events/${event.id}/reminders`).set(alice.auth);
    expect(res.body.data.map((r: any) => r.offsetMinutes).sort((a: number, b: number) => b - a)).toEqual([10080, 1440]);
    expect(res.body.data.every((r: any) => r.source === 'creator')).toBe(true);
  });

  it('refuses a webhook whose amount does not match the order', async () => {
    const spy = initSpy();
    const res = await api().post(`/api/events/${event.id}/tickets`).set(bob.auth).send({ quantity: 1 });
    spy.mockRestore();
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => undefined); // expected log
    await sendWebhook(res.body.reference, 100); // underpaid
    quiet.mockRestore();
    const pays = await api().get('/api/payments/mine').set(bob.auth);
    expect(pays.body.data[0].status).toBe('failed');
    expect(await ticketsFor(bob)).toHaveLength(0);
  });

  it('verifies a payment with Paystack when the webhook never arrives', async () => {
    const init = initSpy();
    const buy = await api().post(`/api/events/${event.id}/tickets`).set(bob.auth).send({ quantity: 1 });
    init.mockRestore();
    const verify = jest.spyOn(paystack, 'verifyTransaction').mockResolvedValue({ status: 'success', reference: buy.body.reference, amount: 500_000, currency: 'NGN', channel: 'card' });
    const res = await api().get(`/api/payments/verify/${buy.body.reference}`).set(bob.auth);
    expect(res.status).toBe(200);
    expect(res.body.payment.status).toBe('success');
    expect(res.body.tickets).toHaveLength(1);
    // someone else cannot poke at it
    expect((await api().get(`/api/payments/verify/${buy.body.reference}`).set(alice.auth)).status).toBe(403);
    verify.mockRestore();
  });

  it('refuses to sell more tickets than are left', async () => {
    // capacity 4, 3 sold -> asking for 2 must fail
    const res = await api().post(`/api/events/${event.id}/tickets`).set(alice.auth).send({ quantity: 2 });
    expect(res.status).toBe(409);
  });

  it('gives the holder a QR code (png or data URL) and nobody else', async () => {
    const png = await api().get(`/api/tickets/${ticketIds[0]}/qr`).set(alice.auth).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(png.status).toBe(200);
    expect(png.headers['content-type']).toBe('image/png');
    expect((png.body as Buffer).subarray(1, 4).toString()).toBe('PNG');

    const data = await api().get(`/api/tickets/${ticketIds[0]}/qr?format=dataurl`).set(alice.auth);
    expect(data.body.dataUrl).toMatch(/^data:image\/png;base64,/);
    expect((await api().get(`/api/tickets/${ticketIds[0]}/qr`).set(bob.auth)).status).toBe(403);
    expect((await api().get(`/api/tickets/${ticketIds[0]}/qr`).set(creator.auth)).status).toBe(403);
  });

  it('lets the event creator scan a ticket exactly once', async () => {
    const code = buildQrPayload(ticketIds[0]);
    const first = await api().post('/api/tickets/verify').set(creator.auth).send({ code });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ valid: true, holder: { email: alice.email } });

    const again = await api().post('/api/tickets/verify').set(creator.auth).send({ code });
    expect(again.status).toBe(409);

    expect((await api().post('/api/tickets/verify').set(otherCreator.auth).send({ code: buildQrPayload(ticketIds[1]) })).status).toBe(403);
    expect((await api().post('/api/tickets/verify').set(creator.auth).send({ code: `${ticketIds[1]}.forgedforgedforgedforgedforged12` })).status).toBe(400);
    expect((await api().post('/api/tickets/verify').set(alice.auth).send({ code })).status).toBe(403);
  });

  it('reports per-event and all-time analytics', async () => {
    const ev = await api().get(`/api/analytics/events/${event.id}`).set(creator.auth);
    expect(ev.status).toBe(200);
    expect(ev.body).toMatchObject({
      ticketsSold: 3,
      attendees: 2, // alice + bob
      checkedInTickets: 1,
      checkedInAttendees: 1,
      ticketsRemaining: 1,
      revenue: 15000,
    });
    expect(ev.body.paymentsByStatus).toMatchObject({ success: 2, failed: 1 });

    const all = await api().get('/api/analytics/overview').set(creator.auth);
    expect(all.body.totalTicketsSold).toBeGreaterThanOrEqual(3);
    expect(all.body.totalAttendees).toBeGreaterThanOrEqual(2);
    expect(all.body.totalCheckedInTickets).toBeGreaterThanOrEqual(1);
    expect(all.body.events.find((e: any) => e.eventId === event.id)).toMatchObject({ ticketsSold: 3, checkedInTickets: 1, revenue: 15000 });

    expect((await api().get(`/api/analytics/events/${event.id}`).set(otherCreator.auth)).status).toBe(403);
  });

  it('shows creators the payment details for their events only', async () => {
    const res = await api().get(`/api/payments?eventId=${event.id}`).set(creator.auth);
    expect(res.body.total).toBe(3);
    expect(res.body.totalSuccessfulAmount).toBe(15000);
    expect(res.body.data[0].payer).toHaveProperty('email');
    expect(res.body.data[0].eventTitle).toBeDefined();
    const ok = await api().get('/api/payments?status=success').set(creator.auth);
    expect(ok.body.data.every((p: any) => p.status === 'success')).toBe(true);
    const theirs = await api().get(`/api/payments?eventId=${event.id}`).set(otherCreator.auth);
    expect(theirs.body.total).toBe(0);
  });

  it('lists attendees for the creator', async () => {
    const res = await api().get(`/api/events/${event.id}/attendees`).set(creator.auth);
    expect(res.body.data).toHaveLength(3);
    expect(res.body.data.filter((a: any) => a.status === 'used')).toHaveLength(1);
    expect((await api().get(`/api/events/${event.id}/attendees`).set(otherCreator.auth)).status).toBe(403);
  });
});

describe('free events and overselling', () => {
  it('issues free tickets immediately and never oversells under concurrency', async () => {
    const ev = await createEvent(creator, { price: 0, capacity: 1, reminders: [] });
    const results = await Promise.all([alice, bob].map((u) => api().post(`/api/events/${ev.id}/tickets`).set(u.auth).send({})));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409]);
    const detail = await api().get(`/api/events/${ev.id}`).set(alice.auth);
    expect(detail.body.event.ticketsSold).toBe(1);
  });
});

describe('reminders', () => {
  let ev: { id: string };
  beforeAll(async () => {
    ev = await createEvent(creator, { price: 0, reminders: [{ amount: 1, unit: 'days' }] });
  });

  it('lets eventees set flexible reminders of their own', async () => {
    const one = await api().post(`/api/events/${ev.id}/reminders`).set(alice.auth).send({ amount: 3, unit: 'hours' });
    expect(one.status).toBe(201);
    expect(one.body.reminder).toMatchObject({ offsetMinutes: 180, leadTime: '3 hours', source: 'user' });

    const repeat = await api().post(`/api/events/${ev.id}/reminders`).set(alice.auth).send({ offsetMinutes: 180 });
    expect(repeat.body.reminder.id).toBe(one.body.reminder.id); // idempotent

    const bulk = await api().post(`/api/events/${ev.id}/reminders`).set(alice.auth).send({ reminders: [{ amount: 1, unit: 'weeks' }, { offsetMinutes: 45 }] });
    expect(bulk.status).toBe(201);
    expect(bulk.body.data).toHaveLength(2);

    const list = await api().get('/api/reminders').set(alice.auth);
    expect(list.body.data.filter((r: any) => r.eventId === ev.id)).toHaveLength(3);
    expect((await api().get('/api/reminders').set(bob.auth)).body.data.filter((r: any) => r.eventId === ev.id)).toHaveLength(0);
  });

  it('rejects invalid or already-passed reminders', async () => {
    expect((await api().post(`/api/events/${ev.id}/reminders`).set(alice.auth).send({ amount: 2 })).status).toBe(400);
    expect((await api().post(`/api/events/${ev.id}/reminders`).set(alice.auth).send({ amount: 90, unit: 'days' })).status).toBe(400);
  });

  it('deletes only your own reminders', async () => {
    const r = await api().post(`/api/events/${ev.id}/reminders`).set(alice.auth).send({ offsetMinutes: 5000 });
    const id = r.body.reminder.id;
    expect((await api().delete(`/api/reminders/${id}`).set(bob.auth)).status).toBe(404);
    expect((await api().delete(`/api/reminders/${id}`).set(alice.auth)).status).toBe(204);
  });

  it('re-times reminders when the creator moves the event', async () => {
    const e = await createEvent(creator, { price: 0, reminders: [{ amount: 1, unit: 'days' }] });
    await api().post(`/api/events/${e.id}/tickets`).set(bob.auth).send({});
    const before = (await api().get(`/api/events/${e.id}/reminders`).set(bob.auth)).body.data[0];
    expect(before.source).toBe('creator');

    const newStart = inDays(40);
    await api().patch(`/api/events/${e.id}`).set(creator.auth).send({ startsAt: newStart, reminders: [{ amount: 2, unit: 'days' }] });
    const after = (await api().get(`/api/events/${e.id}/reminders`).set(bob.auth)).body.data;
    expect(after).toHaveLength(1);
    expect(after[0].offsetMinutes).toBe(2880);
    expect(new Date(after[0].remindAt).getTime()).toBe(new Date(newStart).getTime() - 2880 * 60_000);
  });

  it('emails due reminders exactly once', async () => {
    const soon = await createEvent(creator, { price: 0, startsAt: inMinutes(120), reminders: [{ offsetMinutes: 60 }] });
    await api().post(`/api/events/${soon.id}/tickets`).set(alice.auth).send({});
    const sendMail = jest.spyOn(mail, 'sendMail').mockResolvedValue();

    expect(await processDueReminders(new Date())).toBe(0); // not due yet (due in ~60 min)
    const later = new Date(Date.now() + 61 * 60_000);
    expect(await processDueReminders(later)).toBe(1);
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: alice.email, subject: expect.stringContaining('1 hour') }));
    expect(await processDueReminders(later)).toBe(0); // already sent

    const row = await AppDataSource.getRepository(Reminder).findOneBy({ eventId: soon.id, userId: alice.id });
    expect(row?.sentAt).not.toBeNull();
    sendMail.mockRestore();
  });
});

describe('sharing', () => {
  it('returns share links for major platforms and an Open Graph page', async () => {
    const ev = await createEvent(creator, { title: 'Comedy <b>Night</b>' });
    const links = await api().get(`/api/events/${ev.id}/share`); // public
    expect(links.status).toBe(200);
    expect(links.body.url).toBe(`https://eventful.test/share/events/${ev.id}`);
    expect(Object.keys(links.body.links)).toEqual(expect.arrayContaining(['twitter', 'facebook', 'linkedin', 'whatsapp', 'telegram', 'email']));
    expect(links.body.links.twitter).toContain(encodeURIComponent(links.body.url));

    const page = await api().get(`/share/events/${ev.id}`);
    expect(page.status).toBe(200);
    expect(page.text).toContain('property="og:title"');
    expect(page.text).toContain('Comedy &lt;b&gt;Night&lt;/b&gt;'); // escaped, no HTML injection
    expect(page.text).not.toContain('<b>Night</b>');
  });
});

describe('platform', () => {
  it('serves health and API docs', async () => {
    expect((await api().get('/health')).body.status).toBe('ok');
    const spec = await api().get('/api/docs.json');
    expect(spec.body.openapi).toBe('3.0.3');
    expect(Object.keys(spec.body.paths).length).toBeGreaterThan(15);
    expect((await api().get('/api/docs/')).status).toBe(200);
  });

  it('handles malformed JSON and unknown routes', async () => {
    const bad = await api().post('/api/auth/login').set('Content-Type', 'application/json').send('{oops');
    expect(bad.status).toBe(400);
    expect((await api().get('/api/nothing')).status).toBe(404);
  });
});
