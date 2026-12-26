import { LEGAL } from "./legal-config";

export const OTP_EMAIL_TTL_MINUTES = 10;

export interface OtpEmailContent {
  subject: string;
  html: string;
  text: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function normalizeOtpCode(code: string): string {
  const digits = code.replace(/\D/g, "");
  if (digits.length !== 6) {
    throw new Error("otp_email_invalid_code");
  }
  return digits;
}

export function renderOtpEmail(codeRaw: string): OtpEmailContent {
  const code = normalizeOtpCode(codeRaw);
  const safeCode = escapeHtml(code);
  const ttl = String(OTP_EMAIL_TTL_MINUTES);
  const support = LEGAL.supportEmail;
  const companyHy = LEGAL.companyNameHy;
  const companyRu = LEGAL.companyNameRu;

  const subject = "MarketPro — հաստատման կոդ / код подтверждения";

  const text = [
    "MarketPro",
    "",
    "Հաստատման կոդ / Код подтверждения",
    "",
    "Դուք ստացել եք այս նամակը, որովհետև MarketPro-ում պահանջվել է մուտքի կամ էլ. փոստի հաստատման կոդ։",
    `Կոդը գործում է ${ttl} րոպե։ Պատճենեք այն և տեղադրեք MarketPro-ում։`,
    "",
    "Вы получили это письмо, потому что в MarketPro запрошен код для входа или подтверждения почты.",
    `Код действует ${ttl} минут. Скопируйте его и вставьте в MarketPro.`,
    "",
    code,
    "",
    "Եթե դուք չեք պահանջել այս կոդը, անտեսեք այս նամակը։",
    "Если вы не запрашивали этот код, просто проигнорируйте это письмо.",
    "",
    `Gold Cars LLC · ${companyHy} · ${companyRu}`,
    support,
    LEGAL.domain,
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="hy">
<head>
  <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light" />
  <meta name="supported-color-schemes" content="light" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">
    MarketPro · ${safeCode} · ${ttl} րոպե / ${ttl} минут
  </div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f1f5f9;margin:0;padding:0;width:100%;">
    <tr>
      <td align="center" style="padding:24px 12px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background-color:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;">
          <tr>
            <td style="background-color:#0f172a;padding:28px 32px 24px 32px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="font-family:Arial,Helvetica,sans-serif;font-size:13px;letter-spacing:2px;text-transform:uppercase;color:#f59e0b;font-weight:700;">
                    ${escapeHtml(LEGAL.domain)}
                  </td>
                </tr>
                <tr>
                  <td style="padding-top:8px;font-family:Arial,Helvetica,sans-serif;font-size:28px;line-height:34px;color:#ffffff;font-weight:700;">
                    MarketPro
                  </td>
                </tr>
                <tr>
                  <td style="padding-top:10px;">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td style="width:56px;height:4px;background-color:#f59e0b;border-radius:999px;font-size:0;line-height:0;">&nbsp;</td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:32px 32px 8px 32px;font-family:Arial,Helvetica,sans-serif;">
              <p style="margin:0 0 8px 0;font-size:22px;line-height:28px;font-weight:700;color:#0f172a;">
                Հաստատման կոդ
              </p>
              <p style="margin:0 0 20px 0;font-size:18px;line-height:24px;font-weight:700;color:#334155;">
                Код подтверждения
              </p>
              <p style="margin:0 0 12px 0;font-size:15px;line-height:23px;color:#334155;">
                Դուք ստացել եք այս նամակը, որովհետև MarketPro-ում պահանջվել է մուտքի կամ էլ.&nbsp;փոստի հաստատման կոդ։ Կոդը գործում է <strong>${ttl}&nbsp;րոպե</strong>։ Պատճենեք այն և տեղադրեք MarketPro-ում։
              </p>
              <p style="margin:0 0 24px 0;font-size:15px;line-height:23px;color:#334155;">
                Вы получили это письмо, потому что в MarketPro запрошен код для входа или подтверждения почты. Код действует <strong>${ttl}&nbsp;минут</strong>. Скопируйте его и вставьте в MarketPro.
              </p>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:0 32px 8px 32px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#fffbeb;border:1px solid #f59e0b;border-radius:12px;">
                <tr>
                  <td align="center" style="padding:18px 16px 8px 16px;font-family:Arial,Helvetica,sans-serif;font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#b45309;font-weight:700;">
                    Կոդ / Код
                  </td>
                </tr>
                <tr>
                  <td align="center" style="padding:4px 16px 20px 16px;">
                    <div style="user-select: all; -webkit-user-select: all; -moz-user-select: all; -ms-user-select: all; font-family: Consolas, Monaco, 'Courier New', monospace; font-size: 32px; letter-spacing: 6px; font-weight: 700; line-height: 40px; color: #0f172a;">${safeCode}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 32px 8px 32px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;color:#64748b;">
              Կրկնակի սեղմեք կոդի վրա՝ այն ամբողջությամբ պատճենելու համար։
              <br />
              Дважды нажмите на код, чтобы скопировать его целиком.
            </td>
          </tr>
          <tr>
            <td style="padding:16px 32px 28px 32px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;color:#475569;">
              Եթե դուք չեք պահանջել այս կոդը, անտեսեք այս նամակը։
              <br />
              Если вы не запрашивали этот код, просто проигнорируйте это письмо.
            </td>
          </tr>
          <tr>
            <td style="background-color:#0f172a;padding:20px 32px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#cbd5e1;">
              Gold Cars LLC · ${escapeHtml(companyHy)} · ${escapeHtml(companyRu)}
              <br />
              <a href="mailto:${escapeHtml(support)}" style="color:#f59e0b;text-decoration:none;">${escapeHtml(support)}</a>
              · ${escapeHtml(LEGAL.domain)}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, html, text };
}
