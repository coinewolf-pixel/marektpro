import type { Transporter } from "nodemailer";
import { DomainError } from "./domain-error";
import { readSetting, writeSetting } from "./platform-settings";
import { seal, unseal } from "./secret-box";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  /** Номер письма, на которое это ответ: у получателя они лягут в одну переписку. */
  inReplyTo?: string;
  attachments?: Array<{ filename: string; contentType: string; content: Uint8Array }>;
}

const KEY = "mail";
const SECRET = "mail";
const DEFAULT_FROM = "MarketPro <noreply@marketpro.am>";
const TIMEOUT_MS = 15_000;

interface StoredMail {
  host: string;
  port: number;
  /** Адрес ящика: он же вход на почтовый сервер и отправитель писем. */
  user: string;
  /** Пароль ящика. Зашифрован, наружу не отдаётся. */
  secret: string;
}

interface MailServer {
  host: string;
  port: number;
  user: string;
  password: string;
  from: string;
  source: "admin" | "server";
}

/** Почта из /admin/settings, а если её там нет, из файла сервера. */
async function mailServer(): Promise<MailServer | null> {
  const stored = await readSetting<StoredMail>(KEY);
  const password = stored ? unseal(SECRET, stored.secret) : null;
  if (stored && password) return { host: stored.host, port: stored.port, user: stored.user, password, from: `MarketPro <${stored.user}>`, source: "admin" };
  if (!process.env.SMTP_HOST) return null;
  return {
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    user: process.env.SMTP_USER || "",
    password: process.env.SMTP_PASS || "",
    from: process.env.MAIL_FROM || DEFAULT_FROM,
    source: "server",
  };
}

async function transport(server: Pick<MailServer, "host" | "port" | "user" | "password">): Promise<Transporter> {
  const nodemailer = await import("nodemailer");
  return nodemailer.createTransport({
    host: server.host,
    port: server.port,
    secure: server.port === 465,
    // пароль ящика не должен уйти открытым текстом, даже если сервер сам шифрование не предложил
    requireTLS: Boolean(server.user) && server.port !== 465,
    auth: server.user ? { user: server.user, pass: server.password } : undefined,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  });
}

/** Ящик, подключённый в админке: его письма можно и читать. */
export async function ownMailbox(): Promise<Pick<MailServer, "host" | "user" | "password"> | null> {
  const server = await mailServer();
  return server?.source === "admin" ? server : null;
}

/** Настроена ли отправка писем. В разработке письма печатаются в журнал. */
export async function mailConfigured(): Promise<boolean> {
  return Boolean(process.env.RESEND_API_KEY || (await mailServer())) || process.env.NODE_ENV !== "production";
}

export async function sendMail(message: MailMessage): Promise<void> {
  const server = await mailServer();
  const { to, subject, text, html, replyTo, inReplyTo } = message;
  const files = message.attachments?.map((file) => ({ ...file, content: Buffer.from(file.content) }));
  // ящик, указанный в админке, главнее старых настроек в файле сервера
  if (process.env.RESEND_API_KEY && server?.source !== "admin") {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ from: process.env.MAIL_FROM || DEFAULT_FROM, to: [to], subject, text, ...(html ? { html } : {}), ...(replyTo ? { reply_to: replyTo } : {}), ...(files ? { attachments: files.map((file) => ({ filename: file.filename, content: file.content.toString("base64") })) } : {}) }),
    });
    if (!response.ok) throw new Error(`resend_failed_${response.status}`);
    return;
  }
  if (server) {
    await (await transport(server)).sendMail({ from: server.from, to, subject, text, ...(html ? { html } : {}), ...(replyTo ? { replyTo } : {}), ...(inReplyTo ? { inReplyTo, references: inReplyTo } : {}), ...(files ? { attachments: files } : {}) });
    return;
  }
  if (process.env.NODE_ENV !== "production") {
    console.info(`[marketpro-mail] ${to}: ${subject}${files ? ` [${files.map((file) => file.filename).join(", ")}]` : ""}\n${text}`);
    return;
  }
  throw new Error("mailer_not_configured");
}

/** Состояние для админки: без пароля. */
export async function mailStatus() {
  const server = await mailServer();
  if (server) return { enabled: true, host: server.host, port: server.port, user: server.user, source: server.source as "admin" | "server" };
  return { enabled: Boolean(process.env.RESEND_API_KEY), host: "", port: 465, user: "", source: process.env.RESEND_API_KEY ? ("server" as const) : null };
}

export type MailStatus = Awaited<ReturnType<typeof mailStatus>>;

/** Сохраняет ящик, только если почтовый сервер его принял: иначе о неверном пароле узнали бы магазины, а не владелец. */
export async function saveMail(input: { host?: unknown; port?: unknown; user?: unknown; password?: unknown }): Promise<void> {
  const host = String(input.host ?? "").trim().toLowerCase();
  const port = Number(input.port);
  const user = String(input.user ?? "").trim().toLowerCase();
  const password = String(input.password ?? "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) throw new DomainError("mail_host");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new DomainError("mail_host");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user)) throw new DomainError("mail_user");
  if (!password || password.length > 200) throw new DomainError("mail_login");
  const connection = await transport({ host, port, user, password });
  try {
    await connection.verify();
  } catch (error) {
    throw new DomainError((error as { code?: string }).code === "EAUTH" ? "mail_login" : "mail_connect");
  } finally {
    connection.close();
  }
  await writeSetting(KEY, { host, port, user, secret: seal(SECRET, password) } satisfies StoredMail);
}

export async function removeMail(): Promise<void> {
  await writeSetting(KEY, null);
}
