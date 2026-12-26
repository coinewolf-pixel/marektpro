import { searchClassifiers } from "@/lib/classifiers";
import { getStore } from "@/lib/domain";
import { lookupMasterCatalog, searchMasterCatalog, toPublicCatalogItem } from "@/lib/master-catalog";
import { requireSession } from "@/lib/rbac-http";
import { ok } from "@/lib/api";

export async function GET(request: Request) {
  const session = requireSession(request);
  if (session instanceof Response) return session;
  const url = new URL(request.url);
  const barcode = url.searchParams.get("barcode") ?? "";
  const q = url.searchParams.get("q") ?? "";
  const searchAll = url.searchParams.get("all") === "1" || url.searchParams.get("all") === "true";
  const store = await getStore(session.storeId);
  if (barcode) {
    const item = await lookupMasterCatalog(barcode);
    const publicItem = item ? toPublicCatalogItem(item) : null;
    return ok({
      item: publicItem,
      items: publicItem ? [publicItem] : [],
      classifiers: publicItem ? searchClassifiers(publicItem.atgCode, 8) : [],
    });
  }
  const items = q ? (await searchMasterCatalog(q, 20, { store, searchAll })).map(toPublicCatalogItem) : [];
  return ok({
    item: items[0] ?? null,
    items,
    classifiers: q ? searchClassifiers(q, 12) : [],
  });
}
