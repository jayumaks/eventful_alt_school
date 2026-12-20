import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { Role } from '../entities/User';
import { forbidden, unauthorized } from '../utils/errors';

export interface AuthUser {
  id: string;
  role: Role;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
    rawBody?: Buffer;
  }
}

/** Requires a valid `Authorization: Bearer <jwt>` header. */
export function authenticate(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return next(unauthorized());
  try {
    const payload = jwt.verify(header.slice(7), env.jwtSecret) as { sub: string; role: Role };
    req.user = { id: payload.sub, role: payload.role };
    next();
  } catch {
    next(unauthorized('Invalid or expired token'));
  }
}

/** Restricts a route to one role. Must run after `authenticate`. */
export const requireRole =
  (role: Role) => (req: Request, _res: Response, next: NextFunction) =>
    req.user?.role === role ? next() : next(forbidden(`Only ${role}s can do that`));

/** Typed accessor for handlers behind `authenticate`. */
export const me = (req: Request): AuthUser => {
  if (!req.user) throw unauthorized();
  return req.user;
};
