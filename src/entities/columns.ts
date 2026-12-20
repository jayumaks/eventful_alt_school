import { env } from '../config/env';

/** Column type for timestamps that works on both SQLite (dev/test) and Postgres (prod). */
export const dateType = env.dbType === 'postgres' ? 'timestamptz' : 'datetime';
