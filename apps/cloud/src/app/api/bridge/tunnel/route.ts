import { handleDomain, ok, readJson } from "@/lib/api";
import { requireTill } from "@/lib/bridge-auth";
import { findTunnel, relayTunnel } from "@/lib/tax-tunnel";

export const dynamic = "force-dynamic";

const HOLD_MS = 25_000;

/** POST /api/bridge/tunnel: касса забирает байты для налоговой или приносит её ответ. Сами байты зашифрованы. */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJson<{ terminalId?: string; deviceId?: string; tunnelId?: string; action?: string; data?: string; closed?: boolean; error?: string }>(request);
    const terminal = await requireTill(request, body);
    if (terminal instanceof Response) return terminal;
    return ok(await relayTunnel(findTunnel(terminal.storeId, terminal.id, String(body.tunnelId ?? "")), body, HOLD_MS, request.signal));
  } catch (error) {
    return handleDomain(error);
  }
}
