import { handleDomain, ok, readJson } from "@/lib/api";
import { requireTill } from "@/lib/bridge-auth";
import { finishJob } from "@/lib/print-bridge";

export const dynamic = "force-dynamic";

/** POST /api/bridge/result: касса сообщает, напечатан чек или почему нет. */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJson<{
      terminalId?: string;
      deviceId?: string;
      jobId?: string;
      ok?: boolean;
      result?: Record<string, unknown>;
      error?: string;
    }>(request);
    const terminal = await requireTill(request, body);
    if (terminal instanceof Response) return terminal;
    const job = finishJob(terminal.storeId, terminal.id, body.jobId ?? "", {
      ok: Boolean(body.ok),
      result: body.result,
      error: body.error,
    });
    return ok({ accepted: Boolean(job) });
  } catch (error) {
    return handleDomain(error);
  }
}
