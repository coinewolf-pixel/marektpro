import { isWorldBarcode, lookupOnline } from "./barcode-online";
import { recall } from "./barcode-journal";
import { completed } from "./catalog-check";
import { openToPublicItem, toPublicCatalogItem } from "./master-catalog";
import { lookupOpenCatalog } from "./open-catalog";
import { readDb } from "./persistence";
import { fileBarcodes, parseProductFile, type KnownGoods, type LineCodes, type ParsedImport } from "./product-import";
import { shared } from "./shared-state";
import type { Product, PublicMasterCatalogItem } from "./types";

/** Файл, в котором есть только штрихкоды и цены: названия, фирму и код ԱՏԳ берём из базы и каталогов. */

/** Браузер и Cloudflare ждут ответа недолго: сколько успели за это время, остальное в следующем запросе. */
const BUDGET_MS = 20_000;
/** Каталоги чужие, заваливать их нельзя. */
const AT_ONCE = 3;
/**
 * Сколько кодов в сутки узнаём для файлов всех магазинов. Каталоги мы спрашиваем об отдельных товарах, а не выкачиваем
 * (barcode-online, DAY_LIMIT), и большой прайс не должен оставить без ответа продавца, который сканирует товар.
 */
const DAY_LIMIT = 1_000;
/** Каталог промолчал: в этой загрузке тот же код больше не спрашиваем, иначе экран присылал бы файл без конца. */
const SILENT_MS = 10 * 60_000;
const asked = shared("import-asked", () => ({ day: "", count: 0, at: new Map<string, number>() }));

function mayAsk(barcode: string, now = Date.now()): boolean {
  const day = new Date(now).toISOString().slice(0, 10);
  if (asked.day !== day) {
    asked.day = day;
    asked.count = 0;
    asked.at.clear();
  }
  return isWorldBarcode(barcode) && asked.count < DAY_LIMIT && now - (asked.at.get(barcode) ?? 0) > SILENT_MS;
}

/** Что уже известно о штрихкоде, без новых вопросов наружу. */
export function knownGoods(barcode: string): KnownGoods | null {
  const product = lookupOpenCatalog(barcode) ?? recall(barcode) ?? null;
  if (!product) return null;
  return goodsOf(openToPublicItem(product));
}
const goodsOf = ({ nameHy, nameRu, brand, atgCode }: PublicMasterCatalogItem): KnownGoods => ({ nameHy, nameRu, brand: brand ?? "", atgCode });

export interface FileImport extends ParsedImport {
  /** Сколько штрихкодов ещё не спросили: экран присылает тот же файл ещё раз. */
  searching: number;
  /** Штрихкоды без названия, которых не знает ни одна база: остальной файл загружается, а эти магазин называет сам. */
  unknown: string[];
  /** То же, но каталоги об этих товарах сегодня не ответили: завтра файл можно загрузить снова. */
  later: string[];
}

/** products: товары магазина, в который грузят. Прайсу со штрихкодами и новыми ценами названия не нужны. */
export async function readGoodsFile(
  fileName: string,
  buffer: Buffer,
  codes: LineCodes,
  products: readonly Pick<Product, "barcodes" | "nameHy" | "nameRu" | "brand" | "adgCode">[] = [],
  { look = lookupOnline, budget = BUDGET_MS }: { look?: (barcode: string) => Promise<unknown>; budget?: number } = {}
): Promise<FileImport> {
  const own = new Map(products.flatMap((product) => product.barcodes.map((barcode) => [barcode, product] as const)));
  const nameless = fileBarcodes(fileName, buffer, true).filter((barcode) => !own.has(barcode));
  // названия, которые другие магазины уже дали этим товарам
  const { masterCatalog } = nameless.length > 0 ? await readDb({ catalog: { barcodes: nameless } }) : { masterCatalog: [] };
  const fromShops = new Map(masterCatalog.flatMap((item) => (item.barcode ? [[item.barcode, goodsOf(completed(toPublicCatalogItem(item), item.barcode, lookupOpenCatalog(item.barcode)))] as const] : [])));
  const goods = (barcode: string): KnownGoods | null => {
    const mine = own.get(barcode);
    if (mine) return { nameHy: mine.nameHy, nameRu: mine.nameRu, brand: mine.brand ?? "", atgCode: mine.adgCode };
    return fromShops.get(barcode) ?? knownGoods(barcode);
  };
  const waiting = () => nameless.filter((barcode) => !fromShops.has(barcode) && !lookupOpenCatalog(barcode) && recall(barcode) === undefined && mayAsk(barcode));
  const queue = waiting();
  const until = Date.now() + budget;
  const work = async () => {
    while (queue.length > 0 && Date.now() < until && mayAsk(queue[0]!)) {
      const barcode = queue.shift()!;
      asked.at.set(barcode, Date.now());
      asked.count += 1;
      await look(barcode);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  const searching = waiting().length;
  if (searching > 0) return { rows: [], errors: [], searching, unknown: [], later: [] };
  // большой прайс разбираем с передышками: в это время сайтом пользуются другие магазины
  const known = new Map<string, KnownGoods | null>();
  for (const barcode of fileBarcodes(fileName, buffer)) {
    if (known.size % 50 === 49) await new Promise((next) => setImmediate(next));
    known.set(barcode, goods(barcode));
  }
  const { rows, errors } = parseProductFile(fileName, buffer, codes, (barcode) => known.get(barcode) ?? null);
  const nobody = [...new Set(errors.flatMap((error) => error.barcode ?? []))];
  const silent = (barcode: string) => isWorldBarcode(barcode) && recall(barcode) === undefined;
  return { rows, errors: errors.filter((error) => !error.barcode), searching, unknown: nobody.filter((barcode) => !silent(barcode)), later: nobody.filter(silent) };
}
