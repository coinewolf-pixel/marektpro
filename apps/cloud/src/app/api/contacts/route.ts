import { ok } from "@/lib/api";
import { siteContacts } from "@/lib/site-contacts";

/** Куда обращаться за помощью. Открыто всем: то же самое написано на сайте, а касса показывает это до входа. */
export async function GET() {
  const { phone, whatsapp, telegram, supportEmail, email } = await siteContacts();
  return ok({ phone, whatsapp, telegram, email: supportEmail || email });
}
