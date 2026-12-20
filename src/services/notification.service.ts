import nodemailer, { Transporter } from 'nodemailer';
import { env } from '../config/env';

let transporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (!transporter) {
    transporter = env.smtp.host
      ? nodemailer.createTransport({
          host: env.smtp.host,
          port: env.smtp.port,
          auth: env.smtp.user ? { user: env.smtp.user, pass: env.smtp.pass } : undefined,
        })
      : // No SMTP configured: serialise the message instead of sending (logged below).
        nodemailer.createTransport({ jsonTransport: true });
  }
  return transporter;
}

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

/** Sends an email. Without SMTP settings the email is only logged, which is handy in development. */
export async function sendMail(mail: Mail): Promise<void> {
  await getTransporter().sendMail({ from: env.smtp.from, ...mail });
  if (!env.smtp.host && !env.isTest) console.log(`[mail:dev] to=${mail.to} subject="${mail.subject}"\n${mail.text}\n`);
}
