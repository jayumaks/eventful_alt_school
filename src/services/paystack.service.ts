import axios from 'axios';
import crypto from 'crypto';
import { env } from '../config/env';
import { HttpError } from '../utils/errors';

export interface PaystackInitResult {
  authorization_url: string;
  access_code: string;
  reference: string;
}

export interface PaystackVerifyResult {
  status: 'success' | 'failed' | 'abandoned' | 'pending' | 'ongoing' | 'reversed' | string;
  reference: string;
  amount: number; // kobo
  currency: string;
  channel?: string;
  paid_at?: string | null;
}

const http = () =>
  axios.create({
    baseURL: env.paystackBaseUrl,
    timeout: 15_000,
    headers: { Authorization: `Bearer ${env.paystackSecret}` },
  });

function wrap(err: unknown): never {
  const msg = axios.isAxiosError(err) ? (err.response?.data as { message?: string })?.message ?? err.message : (err as Error).message;
  throw new HttpError(502, `Payment provider error: ${msg}`);
}

/** https://paystack.com/docs/api/transaction/#initialize */
export async function initializeTransaction(p: {
  email: string;
  amountKobo: number;
  reference: string;
  callbackUrl: string;
  metadata?: Record<string, unknown>;
}): Promise<PaystackInitResult> {
  try {
    const res = await http().post('/transaction/initialize', {
      email: p.email,
      amount: p.amountKobo,
      reference: p.reference,
      callback_url: p.callbackUrl,
      currency: 'NGN',
      metadata: p.metadata,
    });
    return res.data.data as PaystackInitResult;
  } catch (e) {
    wrap(e);
  }
}

/** https://paystack.com/docs/api/transaction/#verify */
export async function verifyTransaction(reference: string): Promise<PaystackVerifyResult> {
  try {
    const res = await http().get(`/transaction/verify/${encodeURIComponent(reference)}`);
    return res.data.data as PaystackVerifyResult;
  } catch (e) {
    wrap(e);
  }
}

/** Paystack signs webhooks with HMAC-SHA512(rawBody, secretKey) in `x-paystack-signature`. */
export function isValidWebhookSignature(rawBody: Buffer | undefined, signature: string | undefined): boolean {
  if (!rawBody || !signature) return false;
  const expected = crypto.createHmac('sha512', env.paystackSecret).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
