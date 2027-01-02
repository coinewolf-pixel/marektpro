import { searchClassifiers, type ClassifierHit } from "@/lib/classifiers";
import { getStore } from "@/lib/domain";
import { lookupBarcode, searchMasterCatalog, toPublicCatalogItem } from "@/lib/master-catalog";
import { neighbourCodes } from "@/lib/open-catalog";
import { requireSession } from "@/lib/rbac-http";
import { storeFromRequest } from "@/lib/store-request";
import { ok } from "@/lib/api";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const barcode = url.searchParams.get("barcode") ?? "";
  if (barcode) {
    // касса и телефон приходят со своим ключом магазина, кабинет со входом сотрудника
    const withKey = request.headers.get("authorization") || request.headers.get("x-store-token");
    if (!withKey || !(await storeFromRequest(request))) {
      const session = requireSession(request);
      if (session instanceof Response) return session;
    }
    const item = await lookupBarcode(barcode);
    // код неизвестен: подсказываем, что ещё выпускает эта фирма
    const near = item?.atgCode ? [] : neighbourCodes(barcode).map((code) => searchClassifiers(code, 1)[0]).filter((hit): hit is ClassifierHit => hit !== undefined);
    return ok({ item, items: item ? [item] : [], near, classifiers: item?.atgCode ? searchClassifiers(item.atgCode, 8) : [] });
  }
  const session = requireSession(request);
  if (session instanceof Response) return session;
  const q = url.searchParams.get("q") ?? "";
  const searchAll = url.searchParams.get("all") === "1" || url.searchParams.get("all") === "true";
  const store = await getStore(session.storeId);
  const items = q ? (await searchMasterCatalog(q, 20, { store, searchAll })).map(toPublicCatalogItem) : [];
  return ok({
    item: items[0] ?? null,
    items,
    classifiers: q ? searchClassifiers(q, 12) : [],
  });
}
