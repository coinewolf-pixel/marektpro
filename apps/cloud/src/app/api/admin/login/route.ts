import { ADMIN_COOKIE, signAdminSession, verifySuperAdminPassword } from "@/lib/admin";
import { handleDomain, ok, readJson } from "@/lib/api";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export async function POST(request: Request) {
  try {
    rateLimit(`admin-login-ip:${clientIp(request)}`, 10, 10 * 60 * 1000);
  } catch (error) {
    return handleDomain(error);
  }
  const body = await readJson<{ email?: string; password?: string }>(request);
  if (!body.email || !body.password || !verifySuperAdminPassword(body.email, body.password)) {
    return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
  }
  const token = signAdminSession(body.email.trim().toLowerCase());
  const response = ok({ ok: true });
  response.headers.append("set-cookie", `${ADMIN_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${12 * 3600}`);
  return response;
}
