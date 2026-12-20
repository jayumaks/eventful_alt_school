import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env';

const make = (max: number, message: string, windowMs = env.rateLimit.windowMs) =>
  rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: message },
  });

/** Applied to the whole API. */
export const globalLimiter = make(env.rateLimit.max, 'Too many requests, please try again later.');

/** Stricter limiter for register/login to slow down credential stuffing. */
export const authLimiter = make(env.rateLimit.authMax, 'Too many authentication attempts, please try again later.');

/** Ticket purchases hit Paystack, so cap them per client. */
export const purchaseLimiter = make(30, 'Too many purchase attempts, please slow down.', 60 * 60 * 1000);

/** Ticket scanning is bursty at venue entrances, so allow a generous rate. */
export const scanLimiter = make(600, 'Scanning too fast, please slow down.', 60 * 1000);
