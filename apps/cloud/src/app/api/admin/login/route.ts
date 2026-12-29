import { adminCookieHeader, adminPasswordMark, signAdminSession, verifySuperAdminPassword } from "@/lib/admin";
import { handleDomain, ok, readJson } from "@/lib/api";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export async function POST(request: Request) {
  try {
    rateLimit(`admin-login-ip:${clientIp(request)}`, 10, 10 * 60 * 1000);
  } catch (error) {
    return handleDomain(error);
  }
  const body = await readJson<{ email?: string; password?: string }>(request);
  if (!body.email || !body.password || !(await verifySuperAdminPassword(body.email, body.password))) {
    return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
  }
  const email = body.email.trim().toLowerCase();
  const token = signAdminSession(email, await adminPasswordMark(email));
  const response = ok({ ok: true });
  response.headers.append("set-cookie", adminCookieHeader(token));
  return response;
}
