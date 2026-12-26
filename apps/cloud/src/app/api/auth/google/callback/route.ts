import { exchangeGoogleCode, loginOrAttachGoogle } from "@/lib/google-oauth";
import { SESSION_COOKIE, signSession } from "@/lib/session";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  if (!code) return Response.redirect(new URL("/login?error=google", url.origin), 302);
  try {
    const profile = await exchangeGoogleCode(code);
    const result = await loginOrAttachGoogle(profile);
    if ("pending" in result) {
      const pending = Buffer.from(JSON.stringify(profile)).toString("base64url");
      const response = Response.redirect(new URL("/register?google=1", url.origin), 302);
      response.headers.append("set-cookie", `mp_google_pending=${pending}; Path=/; HttpOnly; SameSite=Lax; Max-Age=1800`);
      return response;
    }
    const token = signSession({
      userId: result.id,
      organizationId: result.organizationId,
      storeId: result.storeId,
      role: result.role,
      name: result.name,
      branchId: result.branchId,
      terminalId: result.terminalId,
      exp: Date.now() + 14 * 86400000,
    });
    const response = Response.redirect(new URL("/app", url.origin), 302);
    response.headers.append(
      "set-cookie",
      `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${14 * 86400000}`
    );
    return response;
  } catch {
    return Response.redirect(new URL("/login?error=google", url.origin), 302);
  }
}
