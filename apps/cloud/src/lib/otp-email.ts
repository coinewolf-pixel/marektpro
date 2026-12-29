import type { SiteContacts } from "./contacts";
import { ct } from "./i18n";
import { brandMail, mailLocales } from "./mail-layout";

export const OTP_EMAIL_TTL_MINUTES = 10;

/** Код для входа, регистрации или нового пароля. Язык человека ещё неизвестен, поэтому письмо на двух языках. */
export function renderOtpEmail(codeRaw: string, contacts: SiteContacts) {
  const code = codeRaw.replace(/\D/g, "");
  if (code.length !== 6) throw new Error("otp_email_invalid_code");
  const both = (key: "mail.codeTitle" | "mail.codeLabel") => `${ct("hy", key)} / ${ct("ru", key)}`;
  return brandMail(
    {
      subject: `MarketPro: ${both("mail.codeTitle")}`,
      preview: code,
      code: { label: both("mail.codeLabel"), value: code },
      parts: mailLocales(null).map((locale) => ({
        locale,
        title: ct(locale, "mail.codeTitle"),
        text: [ct(locale, "mail.codeText").replace("{n}", String(OTP_EMAIL_TTL_MINUTES))],
        after: [ct(locale, "mail.codeIgnore")],
      })),
    },
    contacts
  );
}
