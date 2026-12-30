import { accountantCookies, accountantToken, setAccountantPassword } from "@/lib/accountants";
import { handleDomain, ok, readJson } from "@/lib/api";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export async function POST(request: Request) {
  try {
    rateLimit(`login-ip:${clientIp(request)}`, 60, 10 * 60 * 1000);
    const accountant = await setAccountantPassword(await readJson(request));
    const response = ok({ ok: true });
    response.headers.append("set-cookie", accountantCookies(accountantToken(accountant)));
    return response;
  } catch (error) {
    return handleDomain(error);
  }
}
