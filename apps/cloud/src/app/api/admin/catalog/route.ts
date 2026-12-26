import { adminFromRequest } from "@/lib/admin";
import { handleDomain, ok, readJson } from "@/lib/api";
import {
  deleteMasterCatalogItem,
  importMasterCatalogCsv,
  listMasterCatalog,
  upsertMasterCatalogItem,
} from "@/lib/master-catalog";
import type { MasterCatalogItem } from "@/lib/types";

function deny() {
  return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
}

export async function GET(request: Request) {
  if (!adminFromRequest(request)) return deny();
  const url = new URL(request.url);
  const q = url.searchParams.get("q") ?? undefined;
  const industry = url.searchParams.get("industry") ?? undefined;
  return ok({ items: await listMasterCatalog(q, industry) });
}

export async function POST(request: Request) {
  if (!adminFromRequest(request)) return deny();
  try {
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("text/csv") || contentType.includes("text/plain")) {
      return ok(await importMasterCatalogCsv(await request.text()));
    }
    const body = await readJson<
      Partial<MasterCatalogItem> & {
        barcode?: string;
        nameHy: string;
        nameRu: string;
        unit: string;
        atgCode: string;
        category?: string;
        csv?: string;
      }
    >(request);
    if (body.csv) return ok(await importMasterCatalogCsv(body.csv));
    return ok({ item: await upsertMasterCatalogItem(body) });
  } catch (error) {
    return handleDomain(error);
  }
}

export async function DELETE(request: Request) {
  if (!adminFromRequest(request)) return deny();
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return deny();
  await deleteMasterCatalogItem(id);
  return ok({ ok: true });
}
