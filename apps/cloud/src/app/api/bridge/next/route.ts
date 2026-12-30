import { handleDomain, ok, readJson } from "@/lib/api";
import { requireTill } from "@/lib/bridge-auth";
import { waitForJob } from "@/lib/print-bridge";

export const dynamic = "force-dynamic";

/** Держим запрос меньше лимита прокси, касса сразу открывает следующий. */
const HOLD_MS = 25_000;

/** POST /api/bridge/next: MarketPro POS (.exe) ждёт задание на печать от кассы в браузере. */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJson<{
      terminalId?: string;
      deviceId?: string;
      shiftOpen?: boolean;
      hdmConfigured?: boolean;
      version?: string;
      tunnel?: boolean;
    }>(request);
    const terminal = await requireTill(request, body);
    if (terminal instanceof Response) return terminal;
    const job = await waitForJob(
      {
        storeId: terminal.storeId,
        branchId: terminal.branchId,
        terminalId: terminal.id,
        name: terminal.name,
        shiftOpen: Boolean(body.shiftOpen),
        hdmConfigured: Boolean(body.hdmConfigured),
        version: String(body.version ?? "").slice(0, 20),
        tunnel: body.tunnel === true,
      },
      HOLD_MS,
      request.signal
    );
    return ok({ job: job ? { id: job.id, kind: job.kind, userId: job.userId, payload: job.payload } : null });
  } catch (error) {
    return handleDomain(error);
  }
}
