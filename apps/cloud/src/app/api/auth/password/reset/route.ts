import { handleDomain, ok, readJson } from "@/lib/api";
import { resetPasswordWithCode } from "@/lib/password-reset";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export async function POST(request: Request) {
  try {
    rateLimit(`password-reset-ip:${clientIp(request)}`, 30, 10 * 60 * 1000);
    const body = await readJson<{ email?: string; code?: string; password?: string }>(request);
    await resetPasswordWithCode(body.email ?? "", body.code ?? "", body.password ?? "");
    return ok({ ok: true });
  } catch (error) {
    return handleDomain(error);
  }
}
