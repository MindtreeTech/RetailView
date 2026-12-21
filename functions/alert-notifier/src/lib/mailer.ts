import nodemailer from 'nodemailer';
import type { NotifierConfig } from './config';
import type { RenderedEmail } from './planner';
import type { Recipient } from './types';

export interface MailSender {
  send(to: Recipient, email: RenderedEmail): Promise<void>;
}

export function createSmtpSender(config: NotifierConfig): MailSender {
  const transport = nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.password ?? '' } : undefined,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
  return {
    async send(to, email) {
      await transport.sendMail({
        from: config.from,
        to: `"${to.displayName.replace(/"/g, '')}" <${to.email}>`,
        subject: email.subject,
        text: email.text,
        html: email.html,
        headers: { 'X-RetailView-Notification': 'stock-alert' },
      });
    },
  };
}

/** Retries a send with exponential backoff (0.5 s, 1 s, 2 s, ...). */
export async function sendWithRetry(sender: MailSender, to: Recipient, email: RenderedEmail, attempts: number, baseDelayMs = 500): Promise<void> {
  let lastError: unknown;
  for (let i = 0; i < Math.max(1, attempts); i++) {
    try {
      await sender.send(to, email);
      return;
    } catch (err) {
      lastError = err;
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, baseDelayMs * 2 ** i));
    }
  }
  throw lastError;
}
