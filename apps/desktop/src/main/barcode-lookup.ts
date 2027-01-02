import type { ClassifierHit, DesktopSettings, MasterCatalogHit } from "../shared/types.js";

/**
 * Название, фирма и код ԱՏԳ товара по штрихкоду с сайта. hit null: такого кода в базе нет; near: коды других товаров этой фирмы.
 * undefined: спросить не удалось (нет интернета, сайт не ответил). Товар тогда заводят вручную, касса работает дальше.
 */
export async function lookupBarcodeOnline(
  settings: Pick<DesktopSettings, "cloudUrl" | "apiToken">,
  barcode: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ hit: MasterCatalogHit | null; near: ClassifierHit[] } | undefined> {
  if (!settings.cloudUrl || !settings.apiToken) return undefined;
  try {
    const res = await fetchImpl(`${settings.cloudUrl.replace(/\/+$/, "")}/api/catalog/lookup?barcode=${encodeURIComponent(barcode)}`, {
      headers: { authorization: `Bearer ${settings.apiToken}` },
      signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok) return undefined;
    const { item, near } = (await res.json()) as { item?: MasterCatalogHit | null; near?: ClassifierHit[] };
    return { hit: item?.barcode === barcode ? item : null, near: near ?? [] };
  } catch {
    return undefined;
  }
}
