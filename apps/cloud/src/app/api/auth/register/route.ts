import { registerStore } from "@/lib/domain";
import { handleDomain, ok, readJson } from "@/lib/api";
import { isValidEmail, normalizeOtpCode } from "@/lib/email";
import { readGooglePending } from "@/lib/google-oauth";
import { verifyEmailOtp } from "@/lib/otp";
import { sessionCookieOptions, SESSION_COOKIE, signSession } from "@/lib/session";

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
    }>(request);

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
      email: google?.email ?? body.email,
      ownerName: body.ownerName || google?.name || body.storeName,
      password: google ? body.password : body.password,
      googleId: google?.googleId ?? null,
      emailVerified: true,
    });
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
    response.headers.append(
      "set-cookie",
      `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${sessionCookieOptions().maxAge}`
    );
    if (google) {
      response.headers.append("set-cookie", "mp_google_pending=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
    }
    return response;
  } catch (error) {
    return handleDomain(error);
  }
}
