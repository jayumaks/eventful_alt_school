import 'reflect-metadata';

// Rate limiters read their config when the module loads, so set it before requiring the app.
process.env.AUTH_RATE_LIMIT_MAX = '3';
process.env.RATE_LIMIT_MAX = '8';

/* eslint-disable @typescript-eslint/no-var-requires */
const request = require('supertest');
const { createApp } = require('../../src/app');
const { AppDataSource } = require('../../src/config/database');

beforeAll(() => AppDataSource.initialize());
afterAll(() => AppDataSource.destroy());

describe('rate limiting', () => {
  it('throttles repeated login attempts with 429', async () => {
    const app = createApp();
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await request(app).post('/api/auth/login').send({ email: 'a@b.com', password: 'whatever' });
      codes.push(res.status);
    }
    expect(codes).toEqual([401, 401, 401, 429, 429]);
  });

  it('applies a global limit to the API', async () => {
    const app = createApp();
    const codes: number[] = [];
    for (let i = 0; i < 10; i++) codes.push((await request(app).get('/api/events')).status);
    expect(codes.slice(-1)[0]).toBe(429);
    expect(codes[0]).toBe(401);
    // health checks are not rate limited
    expect((await request(app).get('/health')).status).toBe(200);
  });
});
