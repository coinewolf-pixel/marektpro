import { ok } from "@/lib/api";
import { getJob } from "@/lib/print-bridge";
import { requirePermission } from "@/lib/rbac-http";

export const dynamic = "force-dynamic";

/** GET /api/pos/job?id=…: браузер узнаёт, напечатан ли чек. */
export async function GET(request: Request): Promise<Response> {
  const session = requirePermission(request, "pos");
  if (session instanceof Response) return session;
  const job = getJob(session.storeId, new URL(request.url).searchParams.get("id") ?? "");
  // задания нет, если облако перезапустилось: результат неизвестен
  if (!job) return ok({ status: "unknown", result: null, error: null });
  return ok({ status: job.status, result: job.result, error: job.error });
}
