import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { env } from './env';
import { User } from '../entities/User';
import { Event } from '../entities/Event';
import { Payment } from '../entities/Payment';
import { Ticket } from '../entities/Ticket';
import { Reminder } from '../entities/Reminder';

const entities = [User, Event, Payment, Ticket, Reminder];

/**
 * SQLite is used for local development and tests, Postgres in production.
 * `synchronize` keeps the schema in sync automatically (fine for this project;
 * switch to migrations for a long-lived production database).
 */
export const AppDataSource =
  env.dbType === 'postgres'
    ? new DataSource({
        type: 'postgres',
        url: env.databaseUrl,
        ssl: env.nodeEnv === 'production' ? { rejectUnauthorized: false } : false,
        entities,
        synchronize: true,
      })
    : new DataSource({
        type: 'better-sqlite3',
        database: env.sqlitePath,
        entities,
        synchronize: true,
      });
