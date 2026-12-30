import { sendAccountantCode } from "@/lib/accountants";
import { handleDomain, ok, readJson } from "@/lib/api";
import { clientIp, rateLimit } from "@/lib/rate-limit";

/** Код на почту: первый вход бухгалтера или забытый пароль. */
export async function POST(request: Request) {
  try {
    const { email = "" } = await readJson<{ email?: string }>(request);
    rateLimit(`accountant-code:${clientIp(request)}`, 10, 60 * 60 * 1000);
    await sendAccountantCode(String(email));
    return ok({ ok: true });
  } catch (error) {
    return handleDomain(error);
  }
}
