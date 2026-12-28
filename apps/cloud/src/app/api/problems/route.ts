import { listStoreTerminals } from "@/lib/domain";
import { ok } from "@/lib/api";
import { requirePermission } from "@/lib/rbac-http";
import { tillProblems } from "@/lib/till-problems";

/** Журнал ошибок касс своего магазина. */
export async function GET(request: Request) {
  const session = requirePermission(request, "shift_admin");
  if (session instanceof Response) return session;
  const tills = new Map((await listStoreTerminals(session.storeId)).map((till) => [till.id, till.name]));
  return ok({ problems: (await tillProblems(session.storeId)).map((row) => ({ ...row, place: tills.get(row.terminalId) ?? "" })) });
}
