import { createTransport } from "nodemailer";

export type Mail = { to: string; subject: string; text: string };
export type SendMail = (m: Mail) => Promise<void>;

export function smtpMailer(): SendMail {
  const env = process.env;
  const transport = createTransport({
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT ?? 587),
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
  });
  return async (m) => {
    await transport.sendMail({ from: env.SMTP_FROM, ...m });
  };
}

/** The configured mailer, or null when SMTP isn't set up (dev, tests): callers then skip mail. */
export const envMailer = (): SendMail | null => (process.env.SMTP_HOST ? smtpMailer() : null);
