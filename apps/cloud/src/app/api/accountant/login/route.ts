import { accountantCookies, accountantToken, loginAccountant } from "@/lib/accountants";
import { handleDomain, ok, readJson } from "@/lib/api";
import { clientIp, rateLimit, rateLimitClear } from "@/lib/rate-limit";

export async function POST(request: Request) {
  try {
    const { email = "", password = "" } = await readJson<{ email?: string; password?: string }>(request);
    const key = `accountant-login:${String(email).trim().toLowerCase()}`;
    rateLimit(`login-ip:${clientIp(request)}`, 60, 10 * 60 * 1000);
    rateLimit(key, 10, 10 * 60 * 1000);
    const accountant = await loginAccountant(String(email), String(password));
    rateLimitClear(key);
    const response = ok({ ok: true });
    response.headers.append("set-cookie", accountantCookies(accountantToken(accountant)));
    return response;
  } catch (error) {
    return handleDomain(error);
  }
}
