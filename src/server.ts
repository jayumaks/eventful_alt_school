import 'reflect-metadata';
import cron from 'node-cron';
import { createApp } from './app';
import { AppDataSource } from './config/database';
import { env } from './config/env';
import { processDueReminders } from './services/reminder.service';

async function main() {
  await AppDataSource.initialize();
  const app = createApp();
  const server = app.listen(env.port, () => console.log(`Eventful listening on :${env.port} (docs: ${env.appUrl}/api/docs)`));

  // Every minute, email whoever has a reminder that has come due.
  const job = env.enableScheduler
    ? cron.schedule('* * * * *', () => {
        processDueReminders().then(
          (n) => n && console.log(`[reminders] sent ${n}`),
          (e) => console.error('[reminders] run failed', e),
        );
      })
    : null;

  const shutdown = async () => {
    job?.stop();
    server.close();
    await AppDataSource.destroy();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((e) => {
  console.error('Failed to start', e);
  process.exit(1);
});
