import { readAccountant } from "@/lib/accountants";
import { handleDomain, ok, readJson } from "@/lib/api";
import { rememberProgram } from "@/lib/program-address";
import { jsonError } from "@/lib/rbac-http";
import { agentTunnel, relayTunnel, waitTunnel } from "@/lib/tax-tunnel";

export const dynamic = "force-dynamic";

/** Держим запрос меньше лимита прокси, программа сразу открывает следующий. */
const HOLD_MS = 25_000;

/** POST /api/accountant/tunnel: программа бухгалтера соединяет сайт с налоговой для его магазинов. */
export async function POST(request: Request): Promise<Response> {
  const accountant = await readAccountant(request);
  if (!accountant) return jsonError("unauthorized", 401);
  rememberProgram(request);
  try {
    const body = await readJson<{ action?: string; tunnelId?: string; data?: string; closed?: boolean; error?: string }>(request);
    if (body.action === "next") return ok({ tunnelId: await waitTunnel(accountant.id, HOLD_MS, request.signal) });
    return ok(await relayTunnel(agentTunnel(accountant.id, String(body.tunnelId ?? "")), body, HOLD_MS, request.signal));
  } catch (error) {
    return handleDomain(error);
  }
}
