import { searchClassifiers } from "@/lib/classifiers";
import { getStore } from "@/lib/domain";
import { searchMasterCatalog, toPublicCatalogItem } from "@/lib/master-catalog";
import { requireSession } from "@/lib/rbac-http";
import { ok } from "@/lib/api";

export async function GET(request: Request) {
  const session = requireSession(request);
  if (session instanceof Response) return session;
  const url = new URL(request.url);
  const q = url.searchParams.get("q") ?? "";
  const searchAll = url.searchParams.get("all") === "1" || url.searchParams.get("all") === "true";
  const store = await getStore(session.storeId);
  const items = (await searchMasterCatalog(q, 40, { store, searchAll })).map(toPublicCatalogItem);
  return ok({
    items,
    classifiers: q ? searchClassifiers(q, 12) : [],
    industries: store?.industries ?? ["grocery"],
    allIndustries: Boolean(store?.allIndustries),
  });
}
