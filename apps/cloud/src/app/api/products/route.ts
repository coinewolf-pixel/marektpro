import { hasPermission } from "@marketpro/shared";
import { deleteProduct, listProducts, upsertProduct } from "@/lib/domain";
import { handleDomain, ok, readJson } from "@/lib/api";
import { requirePermission, requireSession, stripCost } from "@/lib/rbac-http";
import type { Product } from "@/lib/types";

export async function GET(request: Request) {
  const session = requireSession(request);
  if (session instanceof Response) return session;
  if (!hasPermission(session.role, "pos") && !hasPermission(session.role, "stock")) {
    return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
  }
  const products = listProducts(session.storeId).map((p) => stripCost(session.role, p));
  return ok({ products });
}

export async function POST(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    const body = await readJson<Partial<Product> & { sku: string; nameHy: string; nameRu: string; adgCode: string }>(
      request
    );
    const product = await upsertProduct(session.storeId, body);
    return ok({ product: stripCost(session.role, product) });
  } catch (error) {
    return handleDomain(error);
  }
}

export async function DELETE(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (!id) return new Response(JSON.stringify({ error: "id_required" }), { status: 400 });
    await deleteProduct(session.storeId, id);
    return ok({ ok: true });
  } catch (error) {
    return handleDomain(error);
  }
}
