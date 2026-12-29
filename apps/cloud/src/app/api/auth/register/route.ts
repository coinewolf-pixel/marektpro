import { registerStore } from "@/lib/domain";
import { notifyOwner } from "@/lib/telegram-bot";
import { handleDomain, ok, readJson } from "@/lib/api";
import { isValidEmail, normalizeOtpCode } from "@/lib/email";
import { isLocale } from "@/lib/i18n";
import { readGooglePending } from "@/lib/google-oauth";
import { verifyEmailOtp } from "@/lib/otp";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { sessionCookieHeader, signSession } from "@/lib/session";

export async function POST(request: Request) {
  try {
    const body = await readJson<{
      storeName: string;
      ownerName: string;
      phone?: string;
      email?: string;
      password?: string;
      taxRegime: "turnover" | "vat" | "micro";
      defaultDep: number;
      tin?: string;
      consent: boolean;
      industries?: string[];
      allIndustries?: boolean;
      code?: string;
      locale?: string;
    }>(request);

    rateLimit(`register-ip:${clientIp(request)}`, 20, 60 * 60 * 1000);
    const google = readGooglePending(request);
    if (!google) {
      if (!isValidEmail(body.email)) {
        return new Response(JSON.stringify({ error: "invalid_email" }), { status: 400 });
      }
      if (!normalizeOtpCode(body.code)) {
        return new Response(JSON.stringify({ error: "otp_required" }), { status: 400 });
      }
      await verifyEmailOtp(body.email!, body.code!, "verify_email");
    }

    const result = await registerStore({
      ...body,
      locale: isLocale(body.locale) ? body.locale : null,
      email: google?.email ?? body.email,
      ownerName: body.ownerName || google?.name || body.storeName,
      password: google ? body.password : body.password,
      googleId: google?.googleId ?? null,
      emailVerified: true,
    });
    void notifyOwner((t) => [`🏪 ${t("bot.newStore")}`, body.storeName, result.user.name, result.user.phone, result.user.email].filter(Boolean).join("\n"), "newStore");
    const token = signSession({
      userId: result.user.id,
      organizationId: result.organizationId,
      storeId: result.storeId,
      role: result.user.role,
      name: result.user.name,
      branchId: result.user.branchId,
      terminalId: result.user.terminalId,
      exp: Date.now() + 14 * 86400000,
    });
    const response = ok({ user: result.user });
    response.headers.append("set-cookie", sessionCookieHeader(token));
    if (google) {
      response.headers.append("set-cookie", "mp_google_pending=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
    }
    return response;
  } catch (error) {
    return handleDomain(error);
  }
}
