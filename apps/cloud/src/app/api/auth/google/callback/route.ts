import { redirectWithCookies } from "@/lib/api";
import { exchangeGoogleCode, loginOrAttachGoogle, readCookie, signGooglePending } from "@/lib/google-oauth";
import { sessionCookieHeader, signSession } from "@/lib/session";

const secureFlag = () => (process.env.NODE_ENV === "production" ? "; Secure" : "");
const clearState = () => `mp_oauth_state=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag()}`;

export async function GET(request: Request) {
  const url = new URL(request.url);
  const fail = () => redirectWithCookies(new URL("/login?error=google", url.origin), [clearState()]);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const savedState = readCookie(request, "mp_oauth_state");
  // защита от подмены входа: state из адреса должен совпасть с тем, что сервер выдал этому браузеру
  if (!code || !state || !savedState || state !== savedState) return fail();
  try {
    const profile = await exchangeGoogleCode(code);
    const result = await loginOrAttachGoogle(profile);
    if ("pending" in result) {
      return redirectWithCookies(new URL("/register?google=1", url.origin), [
        `mp_google_pending=${signGooglePending(profile)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=1800${secureFlag()}`,
        clearState(),
      ]);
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
    return redirectWithCookies(new URL("/app", url.origin), [sessionCookieHeader(token), clearState()]);
  } catch {
    return fail();
  }
}
