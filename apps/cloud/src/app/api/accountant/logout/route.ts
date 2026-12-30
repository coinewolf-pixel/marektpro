import { accountantCookies } from "@/lib/accountants";
import { ok } from "@/lib/api";
import { SESSION_COOKIE } from "@/lib/session";

export async function POST() {
  const response = ok({ ok: true });
  response.headers.append("set-cookie", accountantCookies(null));
  response.headers.append("set-cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  return response;
}
