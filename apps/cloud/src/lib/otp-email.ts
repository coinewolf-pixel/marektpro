import type { SiteContacts } from "./contacts";
import { ct } from "./i18n";
import { brandMail, mailLocales } from "./mail-layout";

export const OTP_EMAIL_TTL_MINUTES = 10;

/**
 * Код для входа, регистрации или нового пароля. Язык человека ещё неизвестен, поэтому письмо на двух языках.
 * Код для /admin назван отдельно: на той же почте бывает и магазин.
 */
export function renderOtpEmail(codeRaw: string, contacts: SiteContacts, admin = false) {
  const code = codeRaw.replace(/\D/g, "");
  if (code.length !== 6) throw new Error("otp_email_invalid_code");
  const title = admin ? "mail.adminCodeTitle" : "mail.codeTitle";
  const both = (key: "mail.codeTitle" | "mail.adminCodeTitle" | "mail.codeLabel") => `${ct("hy", key)} / ${ct("ru", key)}`;
  return brandMail(
    {
      subject: `MarketPro: ${both(title)}`,
      preview: code,
      code: { label: both("mail.codeLabel"), value: code },
      parts: mailLocales(null).map((locale) => ({
        locale,
        title: ct(locale, title),
        text: [ct(locale, "mail.codeText").replace("{n}", String(OTP_EMAIL_TTL_MINUTES))],
        after: [ct(locale, "mail.codeIgnore")],
      })),
    },
    contacts
  );
}
