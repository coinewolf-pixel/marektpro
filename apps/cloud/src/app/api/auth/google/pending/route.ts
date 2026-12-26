import { ok } from "@/lib/api";
import { readGooglePending } from "@/lib/google-oauth";

export async function GET(request: Request) {
  const pending = readGooglePending(request);
  if (!pending) {
    return new Response(JSON.stringify({ error: "google_pending_missing" }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  }
  return ok({ email: pending.email, name: pending.name });
}
