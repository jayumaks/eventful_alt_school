import crypto from 'crypto';
import QRCode from 'qrcode';
import { env } from '../config/env';

/**
 * The QR code encodes `<ticketId>.<signature>`, where the signature is an
 * HMAC of the ticket id. A forged or tampered code is rejected without touching
 * the database; a genuine one is then checked against the ticket's status.
 */
const sign = (ticketId: string) => crypto.createHmac('sha256', env.qrSecret).update(ticketId).digest('base64url').slice(0, 32);

export function buildQrPayload(ticketId: string): string {
  return `${ticketId}.${sign(ticketId)}`;
}

/** Returns the ticket id if the payload's signature is valid, otherwise null. */
export function parseQrPayload(payload: string): string | null {
  const idx = payload.lastIndexOf('.');
  if (idx < 1) return null;
  const ticketId = payload.slice(0, idx);
  const given = Buffer.from(payload.slice(idx + 1));
  const expected = Buffer.from(sign(ticketId));
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  return ticketId;
}

export const qrPng = (ticketId: string) => QRCode.toBuffer(buildQrPayload(ticketId), { type: 'png', width: 400, margin: 2, errorCorrectionLevel: 'M' });
export const qrDataUrl = (ticketId: string) => QRCode.toDataURL(buildQrPayload(ticketId), { width: 400, margin: 2, errorCorrectionLevel: 'M' });
