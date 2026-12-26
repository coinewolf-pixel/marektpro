import { loginUser } from "@/lib/domain";
import { handleDomain, ok, readJson } from "@/lib/api";
import { isValidEmail } from "@/lib/email";
import { clientIp, rateLimit, rateLimitClear } from "@/lib/rate-limit";
import { sessionCookieHeader, signSession } from "@/lib/session";

export async function POST(request: Request) {
  try {
    const body = await readJson<{ loginId?: string; email?: string; password?: string }>(request);
    const email = (body.email || body.loginId || "").trim();
    if (!isValidEmail(email) || !body?.password) {
      return new Response(JSON.stringify({ error: isValidEmail(email) ? "invalid_credentials" : "invalid_email" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }
    rateLimit(`login-ip:${clientIp(request)}`, 60, 10 * 60 * 1000);
    rateLimit(`login:${email.toLowerCase()}`, 10, 10 * 60 * 1000);
    const user = await loginUser(email, body.password);
    rateLimitClear(`login:${email.toLowerCase()}`);
    const token = signSession({
      userId: user.id,
      organizationId: user.organizationId,
      storeId: user.storeId,
      role: user.role,
      name: user.name,
      branchId: user.branchId,
      terminalId: user.terminalId,
      exp: Date.now() + 14 * 86400000,
    });
    const response = ok({ user });
    response.headers.append("set-cookie", sessionCookieHeader(token));
    return response;
  } catch (error) {
    return handleDomain(error);
  }
}
