import { handleDomain, ok, readJson } from "@/lib/api";
import { isValidEmail, normalizeEmail } from "@/lib/email";
import { sendEmailOtp } from "@/lib/otp";
import { readDb } from "@/lib/persistence";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export async function POST(request: Request) {
  try {
    const body = await readJson<{
      storeName?: string;
      ownerName?: string;
      phone?: string;
      email?: string;
      password?: string;
      taxRegime?: "turnover" | "vat" | "micro";
      defaultDep?: number;
      tin?: string;
      consent?: boolean;
      industries?: string[];
      allIndustries?: boolean;
    }>(request);

    rateLimit(`otp-send-ip:${clientIp(request)}`, 20, 60 * 60 * 1000);
    if (!body.consent) {
      return new Response(JSON.stringify({ error: "consent_required" }), { status: 400 });
    }
    if (!isValidEmail(body.email)) {
      return new Response(JSON.stringify({ error: "invalid_email" }), { status: 400 });
    }
    if (!body.password || body.password.length < 6) {
      return new Response(JSON.stringify({ error: "weak_password" }), { status: 400 });
    }
    if (!body.storeName?.trim()) {
      return new Response(JSON.stringify({ error: "store_required" }), { status: 400 });
    }

    const email = normalizeEmail(body.email);
    const phone = body.phone?.trim() || null;
    const db = await readDb({ who: { email, ...(phone ? { phone } : {}) } });
    if (db.users.some((user) => user.email === email)) {
      return new Response(JSON.stringify({ error: "email_taken" }), { status: 409 });
    }
    if (phone && db.users.some((user) => user.phone === phone)) {
      return new Response(JSON.stringify({ error: "phone_taken" }), { status: 409 });
    }

    await sendEmailOtp(email, "verify_email");
    return ok({ ok: true, email });
  } catch (error) {
    return handleDomain(error);
  }
}
