import { createTransport } from "nodemailer";

/** `html` is the branded version (emails/); `text` is always sent too, for text-only clients. */
export type Mail = { to: string; subject: string; text: string; html?: string };
export type SendMail = (m: Mail) => Promise<void>;

type Env = Record<string, string | undefined>;

/**
 * SMTP settings from the environment. Takes the documented names (SMTP_USER, SMTP_FROM) and the common
 * alternatives (SMTP_USERNAME; SMTP_FROM_ADDRESS with SMTP_FROM_NAME), so either style of .env works.
 */
export function smtpConfig(env: Env = process.env) {
  const user = env.SMTP_USER || env.SMTP_USERNAME;
  const address = env.SMTP_FROM || env.SMTP_FROM_ADDRESS;
  const name = env.SMTP_FROM ? undefined : env.SMTP_FROM_NAME;
  return {
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT || 587),
    auth: user ? { user, pass: env.SMTP_PASSWORD ?? "" } : undefined,
    from: name && address ? `"${name.replace(/"/g, "")}" <${address}>` : address,
  };
}

export function smtpMailer(): SendMail {
  const { from, ...transport } = smtpConfig();
  const t = createTransport(transport);
  return async (m) => {
    await t.sendMail({ from, ...m });
  };
}

/** The configured mailer, or null when SMTP isn't set up (dev, tests): callers then skip mail. */
export const envMailer = (): SendMail | null => (process.env.SMTP_HOST ? smtpMailer() : null);
