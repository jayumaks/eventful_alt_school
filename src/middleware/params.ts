import { RequestParamHandler } from 'express';
import { notFound } from '../utils/errors';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `router.param('id', uuidParam)` - malformed ids are simply "not found" (and never reach Postgres' uuid parser). */
export const uuidParam: RequestParamHandler = (_req, _res, next, value) => (UUID.test(String(value)) ? next() : next(notFound()));
