import { redirectWithCookies } from "@/lib/api";
import { googleAuthUrl, googleConfigured } from "@/lib/google-oauth";

export async function GET() {
  if (!googleConfigured()) {
    return new Response(JSON.stringify({ error: "google_not_configured" }), {
      status: 503,
      headers: { "content-type": "application/json" },
    });
  }
  const state = crypto.randomUUID();
  return redirectWithCookies(googleAuthUrl(state), [
    `mp_oauth_state=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${process.env.NODE_ENV === "production" ? "; Secure" : ""}`,
  ]);
}
