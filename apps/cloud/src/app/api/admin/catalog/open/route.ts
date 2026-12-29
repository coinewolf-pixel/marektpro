import { adminFromRequest } from "@/lib/admin";
import { ok } from "@/lib/api";
import { openCatalogStatus, refreshOpenCatalog } from "@/lib/open-catalog";

const deny = () => new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });

export async function GET(request: Request) {
  if (!(await adminFromRequest(request))) return deny();
  return ok(openCatalogStatus());
}

/** Скачать базу сейчас, не дожидаясь расписания. Файл большой, поэтому ответ сразу, а состояние видно на экране. */
export async function POST(request: Request) {
  if (!(await adminFromRequest(request))) return deny();
  void refreshOpenCatalog().catch((error: Error) => console.error("open barcode base not updated:", error.message));
  return ok(openCatalogStatus());
}
