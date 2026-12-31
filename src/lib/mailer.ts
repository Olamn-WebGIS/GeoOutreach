import nodemailer from "nodemailer";

export interface MailerConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

export function getMailerConfig(senderName = "Adeoye Favour Olamilekan"): MailerConfig {
  const host = process.env.SMTP_HOST?.trim() || "smtp.gmail.com";
  const port = Number(process.env.SMTP_PORT?.trim() || "465");
  const secure = (process.env.SMTP_SECURE?.trim().toLowerCase() || "true") !== "false";
  const user = process.env.SMTP_USER?.trim() || "";
  const pass = process.env.SMTP_PASS?.trim() || "";
  const configuredFrom = process.env.SMTP_FROM?.trim();
  const from = configuredFrom || (user ? `"${senderName}" <${user}>` : "");
  return { host, port, secure, user, pass, from };
}

export function isMailerConfigured(config: MailerConfig): boolean {
  return Boolean(config.host && config.port && config.user && config.pass && config.from);
}

export function createMailer(config: MailerConfig) {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.user, pass: config.pass },
  });
}
