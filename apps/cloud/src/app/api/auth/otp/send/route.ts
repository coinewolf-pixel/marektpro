import { handleDomain, ok, readJson } from "@/lib/api";
import { sendEmailOtp } from "@/lib/otp";
import type { OtpPurpose } from "@/lib/types";

export async function POST(request: Request) {
  try {
    const body = await readJson<{ email?: string; purpose?: OtpPurpose }>(request);
    if (!body.email) return new Response(JSON.stringify({ error: "invalid_email" }), { status: 400 });
    const purpose = body.purpose ?? "login";
    return ok(await sendEmailOtp(body.email, purpose));
  } catch (error) {
    return handleDomain(error);
  }
}
