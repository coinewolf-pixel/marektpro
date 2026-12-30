import { hasPermission } from "@marketpro/shared";
import { handleDomain, ok, readJson } from "@/lib/api";
import { requirePermission } from "@/lib/rbac-http";
import { returnToSupplier } from "@/lib/suppliers";

interface Context {
  params: Promise<{ id: string }>;
}

/** Возврат товара поставщику по этому приходу. */
export async function POST(request: Request, context: Context) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    const body = await readJson<{ batchId?: string; lines: Array<{ productId: string; qty: number }> }>(request);
    const document = await returnToSupplier(session.storeId, (await context.params).id, { batchId: body.batchId, lines: body.lines, author: session.name });
    return ok({ document: hasPermission(session.role, "cost_view") ? document : { ...document, totalAmd: null } });
  } catch (error) {
    return handleDomain(error);
  }
}
