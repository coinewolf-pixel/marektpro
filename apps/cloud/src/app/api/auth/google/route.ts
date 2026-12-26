import { googleAuthUrl, googleConfigured } from "@/lib/google-oauth";

export async function GET() {
  if (!googleConfigured()) {
    return new Response(JSON.stringify({ error: "google_not_configured" }), {
      status: 503,
      headers: { "content-type": "application/json" },
    });
  }
  const state = crypto.randomUUID();
  const response = Response.redirect(googleAuthUrl(state), 302);
  response.headers.append("set-cookie", `mp_oauth_state=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600`);
  return response;
}
