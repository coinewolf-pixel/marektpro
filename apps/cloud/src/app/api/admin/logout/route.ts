import { adminCookieHeader } from "@/lib/admin";
import { ok } from "@/lib/api";

export async function POST() {
  const response = ok({ ok: true });
  response.headers.append("set-cookie", adminCookieHeader(""));
  return response;
}
