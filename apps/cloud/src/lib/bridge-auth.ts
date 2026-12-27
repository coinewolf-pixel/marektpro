import { terminalForDevice } from "./domain";
import type { Terminal } from "./types";

export function bearerToken(request: Request): string {
  const auth = request.headers.get("authorization") ?? "";
  return auth.startsWith("Bearer ") ? auth.slice(7).trim() : (request.headers.get("x-store-token") ?? "");
}

export async function requireTill(request: Request, body: { terminalId?: string; deviceId?: string }): Promise<Terminal | Response> {
  const terminal = await terminalForDevice(bearerToken(request), body.terminalId ?? "", body.deviceId ?? "");
  if (!terminal) {
    return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: { "content-type": "application/json" } });
  }
  return terminal;
}
