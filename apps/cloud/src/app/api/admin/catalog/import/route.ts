import { adminFromRequest } from "@/lib/admin";
import { handleDomain, ok } from "@/lib/api";
import { catalogTemplateCsv, importMasterCatalogCsv, importMasterCatalogFile } from "@/lib/master-catalog";
import { readLineCodes } from "@/lib/product-import";

function deny() {
  return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
}

export async function GET(request: Request) {
  if (!(await adminFromRequest(request))) return deny();
  const csv = catalogTemplateCsv();
  return new Response(csv, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="marketpro-master-catalog-template.csv"',
    },
  });
}

export async function POST(request: Request) {
  if (!(await adminFromRequest(request))) return deny();
  try {
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        return new Response(JSON.stringify({ error: "file_required" }), { status: 400 });
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      return ok(await importMasterCatalogFile(file.name, buffer, readLineCodes(form.get("codes"))));
    }
    if (contentType.includes("text/csv") || contentType.includes("text/plain")) {
      return ok(await importMasterCatalogCsv(await request.text()));
    }
    const body = (await request.json()) as { csv?: string };
    if (body.csv) return ok(await importMasterCatalogCsv(body.csv));
    return new Response(JSON.stringify({ error: "file_required" }), { status: 400 });
  } catch (error) {
    return handleDomain(error);
  }
}
