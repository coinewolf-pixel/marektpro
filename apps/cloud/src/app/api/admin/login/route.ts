import { ADMIN_COOKIE, signAdminSession, verifySuperAdminPassword } from "@/lib/admin";
import { ok, readJson } from "@/lib/api";

export async function POST(request: Request) {
  const body = await readJson<{ email?: string; password?: string }>(request);
  if (!body.email || !body.password || !verifySuperAdminPassword(body.email, body.password)) {
    return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
  }
  const token = signAdminSession(body.email.trim().toLowerCase());
  const response = ok({ ok: true });
  response.headers.append("set-cookie", `${ADMIN_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${12 * 3600}`);
  return response;
}
