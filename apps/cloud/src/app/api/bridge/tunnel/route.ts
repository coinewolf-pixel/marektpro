import { handleDomain, ok, readJson } from "@/lib/api";
import { requireTill } from "@/lib/bridge-auth";
import { findTunnel } from "@/lib/tax-tunnel";

export const dynamic = "force-dynamic";

const HOLD_MS = 25_000;

/** POST /api/bridge/tunnel: касса забирает байты для налоговой или приносит её ответ. Сами байты зашифрованы. */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJson<{ terminalId?: string; deviceId?: string; tunnelId?: string; action?: string; data?: string; closed?: boolean; error?: string }>(request);
    const terminal = await requireTill(request, body);
    if (terminal instanceof Response) return terminal;
    const tunnel = findTunnel(terminal.storeId, terminal.id, String(body.tunnelId ?? ""));
    if (!tunnel) return ok({ data: "", closed: true });
    if (body.action === "read") return ok(await tunnel.pull(HOLD_MS, request.signal));
    tunnel.give(Buffer.from(String(body.data ?? ""), "base64"), Boolean(body.closed), String(body.error ?? "").slice(0, 60));
    return ok({ data: "", closed: tunnel.destroyed });
  } catch (error) {
    return handleDomain(error);
  }
}
