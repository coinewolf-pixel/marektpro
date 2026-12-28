export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/** Настроена ли на сервере отправка писем. В разработке письма печатаются в журнал. */
export function mailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY || process.env.SMTP_HOST) || process.env.NODE_ENV !== "production";
}

export async function sendMail(message: MailMessage): Promise<void> {
  if (process.env.RESEND_API_KEY) {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from: process.env.MAIL_FROM || "MarketPro <noreply@marketpro.am>",
        to: [message.to],
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
      }),
    });
    if (!response.ok) {
      throw new Error(`resend_failed_${response.status}`);
    }
    return;
  }

  if (process.env.SMTP_HOST) {
    const nodemailer = await import("nodemailer");
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT || 587) === 465,
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || "" }
        : undefined,
    });
    await transporter.sendMail({
      from: process.env.MAIL_FROM || "MarketPro <noreply@marketpro.am>",
      to: message.to,
      subject: message.subject,
      text: message.text,
      ...(message.html ? { html: message.html } : {}),
    });
    return;
  }

  if (process.env.NODE_ENV !== "production") {
    console.info(`[marketpro-mail] ${message.to}: ${message.subject}\n${message.text}`);
    return;
  }

  throw new Error("mailer_not_configured");
}
