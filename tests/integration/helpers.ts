import crypto from 'crypto';
import request from 'supertest';
import { createApp } from '../../src/app';

export const app = createApp();
export const api = () => request(app);

let n = 0;
export async function registerUser(role: 'creator' | 'eventee', name: string = role) {
  const email = `${name}${++n}-${Date.now()}@test.com`;
  const res = await api().post('/api/auth/register').send({ name: `${name} ${n}`, email, password: 'password123', role });
  expect(res.status).toBe(201);
  return { id: res.body.user.id as string, email, token: res.body.token as string, auth: { Authorization: `Bearer ${res.body.token}` } };
}

export const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();
export const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

export const eventBody = (over: Record<string, unknown> = {}) => ({
  title: 'Afrobeats Live',
  description: 'A night of music',
  category: 'concert',
  venue: 'Eko Convention Centre',
  startsAt: inDays(30),
  price: 5000,
  capacity: 10,
  reminders: [{ amount: 1, unit: 'weeks' }, { amount: 1, unit: 'days' }],
  ...over,
});

export async function createEvent(token: { auth: Record<string, string> }, over: Record<string, unknown> = {}) {
  const res = await api().post('/api/events').set(token.auth).send(eventBody(over));
  expect(res.status).toBe(201);
  return res.body.event as { id: string; [k: string]: any };
}

/** Sends a correctly signed Paystack `charge.success` webhook. */
export function sendWebhook(reference: string, amountKobo: number, secret = 'sk_test_dummy') {
  const body = JSON.stringify({ event: 'charge.success', data: { reference, amount: amountKobo, channel: 'card', paid_at: new Date().toISOString() } });
  const signature = crypto.createHmac('sha512', secret).update(body).digest('hex');
  return api().post('/api/payments/webhook').set('Content-Type', 'application/json').set('x-paystack-signature', signature).send(body);
}
