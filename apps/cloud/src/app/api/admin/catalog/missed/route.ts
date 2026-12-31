import { adminFromRequest } from "@/lib/admin";
import { ok } from "@/lib/api";
import { askedCounts, missedBarcodes } from "@/lib/barcode-journal";
import { lookupOpenCatalog } from "@/lib/open-catalog";
import { readDb } from "@/lib/persistence";

/** Штрихкоды, которые магазины искали и не нашли. Те, что с тех пор появились в базе, в список не входят. */
export async function GET(request: Request) {
  if (!(await adminFromRequest(request))) return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
  const missed = missedBarcodes();
  const { masterCatalog } = await readDb({ catalog: { barcodes: missed.map((row) => row.barcode) } });
  const known = new Set(masterCatalog.map((item) => item.barcode));
  return ok({ items: missed.filter((row) => !known.has(row.barcode) && !lookupOpenCatalog(row.barcode)), online: askedCounts().found });
}
