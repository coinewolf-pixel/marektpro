import { companyAddress, companyName, telHref, telegramUrl, type SiteContacts } from "./contacts";
import { appUrl } from "./google-oauth";
import { ct, type CloudI18nKey, type Locale } from "./i18n";

/**
 * Одно оформление для всех писем: знак MarketPro сверху, обращение, таблица с деталями, кнопка и подвал с
 * данными компании и ссылками. Знак собран из ячеек таблицы, а не из картинки: почта картинки часто прячет.
 * Из тех же данных получается и обычный текст для программ, которые HTML не показывают.
 */
export interface MailPart {
  locale: Locale;
  greeting?: string;
  title?: string;
  /** Абзацы до таблицы. */
  text: string[];
  factsTitle?: string;
  facts?: Array<[label: string, value: string]>;
  total?: [label: string, value: string];
  /** То, что нужно переписать без ошибки: номер счёта для назначения платежа. */
  purpose?: { label: string; value: string; hint: string };
  button?: { label: string; url: string };
  /** Абзацы после кнопки. */
  after?: string[];
}

export interface BrandMail {
  subject: string;
  /** Строка рядом с темой в списке писем. */
  preview: string;
  /** Код из письма: один на все языки, поэтому стоит над текстом. */
  code?: { label: string; value: string };
  /** Часть на каждом языке. Если язык магазина известен, она одна. */
  parts: MailPart[];
}

const FONT = "'Segoe UI',Arial,Helvetica,sans-serif";
const INK = "#111827";
const GRAY = "#4b5563";
const RULE = "#e5e7eb";
const BLUE = "#1f6bff";

const e = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const table = (rows: string, style = "") => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"${style ? ` style="${style}"` : ""}>${rows}</table>`;
const paragraph = (text: string, style = "") => `<p style="margin:0 0 14px;font:400 15px/23px ${FONT};color:${INK};${style}">${e(text).replaceAll("\n", "<br>")}</p>`;
const link = (label: string, url: string) => `<a href="${e(url)}" style="color:${BLUE};text-decoration:none;">${e(label)}</a>`;

export function siteUrl(path = ""): string {
  return `${appUrl().replace(/\/+$/, "")}${path}`;
}

function partHtml(part: MailPart): string {
  const out: string[] = [];
  if (part.title) out.push(`<h1 style="margin:0 0 14px;font:700 21px/28px ${FONT};color:${INK};">${e(part.title)}</h1>`);
  if (part.greeting) out.push(paragraph(part.greeting, "font-weight:700;"));
  out.push(...part.text.map((text) => paragraph(text)));
  if (part.facts?.length) {
    const rows = part.facts.map(
      ([label, value]) =>
        `<tr><td valign="top" style="padding:9px 12px 9px 0;width:42%;font:400 14px/20px ${FONT};color:${GRAY};border-bottom:1px solid ${RULE};">${e(label)}</td><td valign="top" style="padding:9px 0;font:400 14px/20px ${FONT};color:${INK};border-bottom:1px solid ${RULE};">${e(value)}</td></tr>`
    );
    if (part.total) {
      const cell = `padding:13px 0 4px;font:700 18px/24px ${FONT};color:${INK};`;
      rows.push(`<tr><td valign="top" style="${cell}">${e(part.total[0])}</td><td valign="top" style="${cell}">${e(part.total[1])}</td></tr>`);
    }
    if (part.factsTitle) out.push(`<h2 style="margin:22px 0 6px;font:700 15px/22px ${FONT};color:${INK};">${e(part.factsTitle)}</h2>`);
    out.push(table(rows.join(""), "margin:0 0 20px;border-collapse:collapse;"));
  }
  if (part.purpose) {
    const { label, value, hint } = part.purpose;
    out.push(
      table(
        `<tr><td style="padding:16px 18px;border:2px solid ${BLUE};border-radius:10px;"><div style="font:400 14px/20px ${FONT};color:${GRAY};">${e(label)}</div><div style="padding:3px 0 5px;font:700 25px/32px ${FONT};letter-spacing:1px;color:${INK};">${e(value)}</div><div style="font:400 14px/20px ${FONT};color:${GRAY};">${e(hint)}</div></td></tr>`,
        "margin:0 0 20px;border-collapse:separate;"
      )
    );
  }
  if (part.button) {
    out.push(
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;"><tr><td bgcolor="${BLUE}" style="border-radius:9px;"><a href="${e(part.button.url)}" style="display:inline-block;padding:13px 26px;font:700 15px/20px ${FONT};color:#ffffff;text-decoration:none;">${e(part.button.label)}</a></td></tr></table>`
    );
  }
  out.push(...(part.after ?? []).map((text) => paragraph(text, `font-size:14px;line-height:21px;color:${GRAY};`)));
  return `<div lang="${part.locale}">${out.join("")}</div>`;
}

function partText(part: MailPart): string {
  const blocks = [
    [part.title, part.greeting].filter(Boolean).join("\n"),
    part.text.join("\n\n"),
    [part.factsTitle, ...(part.facts ?? []).map((row) => row.join(": ")), part.total?.join(": ")].filter(Boolean).join("\n"),
    part.purpose ? `${part.purpose.label}: ${part.purpose.value}\n${part.purpose.hint}` : "",
    part.button ? `${part.button.label}: ${part.button.url}` : "",
    (part.after ?? []).join("\n\n"),
  ];
  return blocks.filter(Boolean).join("\n\n");
}

/** Подвал: кто пишет и куда обратиться. Пустых полей из настроек здесь не бывает. */
function footer(contacts: SiteContacts, locale: Locale) {
  const t = (key: CloudI18nKey) => ct(locale, key);
  const support = contacts.supportEmail || contacts.email;
  return {
    firm: `${companyName(contacts, locale)}, ${t("contacts.tin")} ${contacts.tin}`,
    address: companyAddress(contacts, locale),
    links: [
      { label: t("mail.footSite"), url: siteUrl() },
      { label: t("mail.footCabinet"), url: siteUrl("/app") },
      { label: support, url: `mailto:${support}` },
      ...(contacts.phone ? [{ label: contacts.phone, url: telHref(contacts.phone) }] : []),
      ...(contacts.telegram ? [{ label: `Telegram ${contacts.telegram}`, url: telegramUrl(contacts.telegram) }] : []),
    ],
    rights: `© ${new Date().getFullYear()} MarketPro. ${t("footer.rights")}`,
  };
}

export function brandMail(mail: BrandMail, contacts: SiteContacts): { subject: string; text: string; html: string; replyTo: string } {
  const main = mail.parts[0]!.locale;
  const foot = footer(contacts, main);
  const small = `font:400 13px/20px ${FONT};color:${GRAY};`;
  const code = mail.code
    ? table(
        `<tr><td align="center" style="padding:18px 16px;background:#eef4ff;border-radius:12px;"><div style="font:700 13px/18px ${FONT};color:${GRAY};">${e(mail.code.label)}</div><div style="padding-top:6px;user-select: all; -webkit-user-select: all;font:700 34px/42px Consolas,Monaco,'Courier New',monospace;letter-spacing:7px;color:${INK};">${e(mail.code.value)}</div></td></tr>`,
        "margin:0 0 22px;border-collapse:separate;"
      )
    : "";
  const html = `<!DOCTYPE html>
<html lang="${main}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${e(mail.subject)}</title></head>
<body style="margin:0;padding:0;background:#eef1f6;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${e(mail.preview)}</div>
${table(
  `<tr><td align="center" style="padding:24px 12px;"><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
<tr><td style="padding:22px 28px;background:#ffffff;border-radius:14px 14px 0 0;border-bottom:1px solid ${RULE};"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="42" height="42" align="center" valign="middle" bgcolor="${BLUE}" style="border-radius:11px;font:700 15px/42px ${FONT};color:#ffffff;">MP</td><td style="padding-left:12px;font:700 21px/26px ${FONT};color:${INK};">MarketPro</td></tr></table></td></tr>
<tr><td style="padding:26px 28px 14px;background:#ffffff;">${code}${mail.parts.map(partHtml).join(`<div style="height:1px;margin:12px 0 26px;background:${RULE};line-height:1px;font-size:1px;">&nbsp;</div>`)}</td></tr>
<tr><td style="padding:18px 28px 24px;background:#ffffff;border-top:1px solid ${RULE};border-radius:0 0 14px 14px;${small}"><b style="color:${INK};">${e(foot.firm)}</b><br>${e(foot.address)}<br>${foot.links.map(({ label, url }) => link(label, url)).join(" &nbsp;·&nbsp; ")}</td></tr>
<tr><td align="center" style="padding:16px 12px 4px;${small}">${e(foot.rights)}</td></tr>
</table></td></tr>`,
  "background:#eef1f6;"
)}
</body></html>`;
  const text = [
    "MarketPro",
    ...(mail.code ? [`${mail.code.label}:`, mail.code.value] : []),
    "",
    mail.parts.map(partText).join("\n\n— — —\n\n"),
    "",
    "--",
    foot.firm,
    foot.address,
    ...foot.links.map(({ label, url }) => (label.includes("@") || url.startsWith("tel:") ? label : `${label}: ${url}`)),
  ].join("\n");
  return { subject: mail.subject, text, html, replyTo: contacts.supportEmail || contacts.email };
}

/** На каких языках писать: на языке магазина, а если он неизвестен, на обоих. */
export function mailLocales(locale: Locale | null | undefined): Locale[] {
  return locale ? [locale] : ["hy", "ru"];
}
