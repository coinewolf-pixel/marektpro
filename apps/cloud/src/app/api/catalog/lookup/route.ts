import { searchClassifiers } from "@/lib/classifiers";
import { lookupMasterCatalog, searchMasterCatalog } from "@/lib/master-catalog";
import { requireSession } from "@/lib/rbac-http";
import { ok } from "@/lib/api";

export async function GET(request: Request) {
  const session = requireSession(request);
  if (session instanceof Response) return session;
  const url = new URL(request.url);
  const barcode = url.searchParams.get("barcode") ?? "";
  const q = url.searchParams.get("q") ?? "";
  if (barcode) {
    const item = await lookupMasterCatalog(barcode);
    return ok({ item, items: item ? [item] : [], classifiers: item ? searchClassifiers(item.atgCode, 8) : [] });
  }
  const items = q ? await searchMasterCatalog(q, 20) : [];
  return ok({
    item: items[0] ?? null,
    items,
    classifiers: q ? searchClassifiers(q, 12) : [],
  });
}
