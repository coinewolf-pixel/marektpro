import { handleDomain, ok, readJson } from "@/lib/api";
import { isValidEmail } from "@/lib/email";
import { sendEmailOtp } from "@/lib/otp";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import type { OtpPurpose } from "@/lib/types";

export async function POST(request: Request) {
  try {
    const body = await readJson<{ email?: string; purpose?: OtpPurpose }>(request);
    if (!isValidEmail(body.email)) {
      return new Response(JSON.stringify({ error: "invalid_email" }), { status: 400 });
    }
    rateLimit(`otp-send-ip:${clientIp(request)}`, 20, 60 * 60 * 1000);
    const purpose = body.purpose ?? "login";
    if (purpose !== "login" && purpose !== "verify_email" && purpose !== "recovery") {
      return new Response(JSON.stringify({ error: "invalid_purpose" }), { status: 400 });
    }
    return ok(await sendEmailOtp(body.email!, purpose));
  } catch (error) {
    return handleDomain(error);
  }
}
