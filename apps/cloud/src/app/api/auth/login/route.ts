import { loginUser } from "@/lib/domain";
import { handleDomain, ok, readJson } from "@/lib/api";
import { sessionCookieOptions, SESSION_COOKIE, signSession } from "@/lib/session";

export async function POST(request: Request) {
  try {
    const body = await readJson<{ loginId?: string; password?: string }>(request);
    if (!body?.loginId || !body?.password) {
      return new Response(JSON.stringify({ error: "invalid_credentials" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }
    const user = await loginUser(body.loginId, body.password);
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
    response.headers.append(
      "set-cookie",
      `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${sessionCookieOptions().maxAge}`
    );
    return response;
  } catch (error) {
    return handleDomain(error);
  }
}
