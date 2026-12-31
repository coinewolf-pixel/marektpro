import { adminFromRequest, listAdminStores } from "@/lib/admin";
import { ok } from "@/lib/api";
import { jsonError } from "@/lib/rbac-http";
import { siteErrors } from "@/lib/site-errors";
import { tillProblems } from "@/lib/till-problems";

/** Ошибки касс всех магазинов: видно, кому помочь, раньше, чем он позвонит. */
export async function GET(request: Request) {
  if (!(await adminFromRequest(request))) return jsonError("forbidden", 403);
  const stores = new Map((await listAdminStores()).map((store) => [store.id, store]));
  return ok({
    site: siteErrors(),
    problems: (await tillProblems()).map((row) => {
      const store = stores.get(row.storeId);
      return { ...row, place: store?.name ?? "", phone: store?.owner?.phone ?? store?.owner?.email ?? "" };
    }),
  });
}
