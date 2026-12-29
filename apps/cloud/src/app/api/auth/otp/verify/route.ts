import { handleDomain, ok, readJson } from "@/lib/api";
import { isValidEmail, normalizeOtpCode } from "@/lib/email";
import { findUserByEmail } from "@/lib/google-oauth";
import { verifyEmailOtp } from "@/lib/otp";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { sessionCookieHeader, signSession } from "@/lib/session";
import type { OtpPurpose } from "@/lib/types";

export async function POST(request: Request) {
  try {
    const body = await readJson<{ email?: string; code?: string; purpose?: OtpPurpose }>(request);
    if (!isValidEmail(body.email) || !normalizeOtpCode(body.code)) {
      return new Response(JSON.stringify({ error: "otp_invalid" }), { status: 400 });
    }
    rateLimit(`otp-verify-ip:${clientIp(request)}`, 40, 10 * 60 * 1000);
    const purpose = body.purpose ?? "login";
    // код для /admin обменивается только на новый пароль админки
    if (purpose !== "login" && purpose !== "verify_email" && purpose !== "recovery") return new Response(JSON.stringify({ error: "invalid_purpose" }), { status: 400 });
    if (purpose === "login") {
      const existing = await findUserByEmail(body.email!);
      if (!existing) return new Response(JSON.stringify({ error: "email_not_registered" }), { status: 404 });
    }
    await verifyEmailOtp(body.email!, body.code!, purpose);
    if (purpose === "verify_email") return ok({ ok: true });
    const user = await findUserByEmail(body.email!);
    if (!user) return new Response(JSON.stringify({ error: "email_not_registered" }), { status: 404 });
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
