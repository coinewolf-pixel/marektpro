import type { DesktopSettings, MasterCatalogHit } from "../shared/types.js";

/**
 * Название, фирма и код ԱՏԳ товара по штрихкоду с сайта. null: такого кода в базе нет.
 * undefined: спросить не удалось (нет интернета, сайт не ответил). Товар тогда заводят вручную, касса работает дальше.
 */
export async function lookupBarcodeOnline(
  settings: Pick<DesktopSettings, "cloudUrl" | "apiToken">,
  barcode: string,
  fetchImpl: typeof fetch = fetch
): Promise<MasterCatalogHit | null | undefined> {
  if (!settings.cloudUrl || !settings.apiToken) return undefined;
  try {
    const res = await fetchImpl(`${settings.cloudUrl.replace(/\/+$/, "")}/api/catalog/lookup?barcode=${encodeURIComponent(barcode)}`, {
      headers: { authorization: `Bearer ${settings.apiToken}` },
      signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok) return undefined;
    const { item } = (await res.json()) as { item?: MasterCatalogHit | null };
    return item?.barcode === barcode ? item : null;
  } catch {
    return undefined;
  }
}
