import crypto from 'crypto';
import { MemoryCache } from '../../src/cache/cache';
import { isValidWebhookSignature } from '../../src/services/paystack.service';
import { buildQrPayload, parseQrPayload } from '../../src/services/qr.service';
import { escapeHtml } from '../../src/services/share.service';
import { describeOffset, normalizeOffsets, reminderSpecSchema, remindAtFor, specToMinutes } from '../../src/utils/time';

describe('reminder time helpers', () => {
  it('converts flexible specs to minutes', () => {
    expect(specToMinutes({ offsetMinutes: 90 })).toBe(90);
    expect(specToMinutes({ amount: 2, unit: 'hours' })).toBe(120);
    expect(specToMinutes({ amount: 1, unit: 'days' })).toBe(1440);
    expect(specToMinutes({ amount: 1, unit: 'weeks' })).toBe(10080);
  });

  it('dedupes offsets and sorts the longest lead time first', () => {
    expect(normalizeOffsets([{ amount: 1, unit: 'days' }, { offsetMinutes: 1440 }, { amount: 1, unit: 'weeks' }])).toEqual([10080, 1440]);
    expect(normalizeOffsets(undefined)).toEqual([]);
  });

  it('computes the absolute reminder time', () => {
    const start = new Date('2030-01-10T12:00:00Z');
    expect(remindAtFor(start, 1440).toISOString()).toBe('2030-01-09T12:00:00.000Z');
  });

  it('describes offsets for humans', () => {
    expect(describeOffset(1500)).toBe('1 day, 1 hour');
    expect(describeOffset(10080)).toBe('1 week');
    expect(describeOffset(2)).toBe('2 minutes');
  });

  it('validates specs', () => {
    expect(reminderSpecSchema.safeParse({}).success).toBe(false);
    expect(reminderSpecSchema.safeParse({ amount: 2 }).success).toBe(false);
    expect(reminderSpecSchema.safeParse({ amount: 2, unit: 'weeks' }).success).toBe(true);
    expect(reminderSpecSchema.safeParse({ offsetMinutes: -5 }).success).toBe(false);
    expect(reminderSpecSchema.safeParse({ amount: 400, unit: 'days' }).success).toBe(false);
  });
});

describe('QR payloads', () => {
  const id = '3f0e6a5e-0000-4000-8000-123456789abc';

  it('round-trips a valid payload', () => {
    expect(parseQrPayload(buildQrPayload(id))).toBe(id);
  });

  it('rejects tampered or forged payloads', () => {
    const good = buildQrPayload(id);
    expect(parseQrPayload(good.replace(id, '3f0e6a5e-0000-4000-8000-000000000000'))).toBeNull();
    expect(parseQrPayload(`${id}.forgedsignature`)).toBeNull();
    expect(parseQrPayload(id)).toBeNull();
    expect(parseQrPayload('')).toBeNull();
  });
});

describe('MemoryCache', () => {
  it('stores, expires and deletes values', async () => {
    const c = new MemoryCache();
    await c.set('a', { n: 1 }, 60);
    expect(await c.get('a')).toEqual({ n: 1 });
    await c.del('a');
    expect(await c.get('a')).toBeNull();

    jest.useFakeTimers().setSystemTime(new Date('2030-01-01T00:00:00Z'));
    await c.set('b', 'x', 1);
    jest.setSystemTime(new Date('2030-01-01T00:00:02Z'));
    expect(await c.get('b')).toBeNull();
    jest.useRealTimers();
  });

  it('counts and evicts the oldest entry when full', async () => {
    const c = new MemoryCache(2);
    expect(await c.incr('v')).toBe(1);
    expect(await c.incr('v')).toBe(2);
    expect(await c.getCounter('v')).toBe(2);
    await c.set('1', 1, 60);
    await c.set('2', 2, 60);
    await c.set('3', 3, 60);
    expect(await c.get('1')).toBeNull();
    expect(await c.get('3')).toBe(3);
  });
});

describe('Paystack webhook signature', () => {
  const body = Buffer.from('{"event":"charge.success"}');
  const sig = crypto.createHmac('sha512', 'sk_test_dummy').update(body).digest('hex');

  it('accepts a correct signature and rejects everything else', () => {
    expect(isValidWebhookSignature(body, sig)).toBe(true);
    expect(isValidWebhookSignature(body, sig.replace(/.$/, '0'))).toBe(false);
    expect(isValidWebhookSignature(body, 'short')).toBe(false);
    expect(isValidWebhookSignature(body, undefined)).toBe(false);
    expect(isValidWebhookSignature(undefined, sig)).toBe(false);
  });
});

describe('escapeHtml', () => {
  it('neutralises markup', () => {
    expect(escapeHtml('<script>"x"&\'</script>')).toBe('&lt;script&gt;&quot;x&quot;&amp;&#39;&lt;/script&gt;');
  });
});
