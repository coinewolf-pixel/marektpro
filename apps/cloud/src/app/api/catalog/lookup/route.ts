import { lookupMasterCatalog } from "@/lib/master-catalog";
import { requireSession } from "@/lib/rbac-http";
import { ok } from "@/lib/api";

export async function GET(request: Request) {
  const session = requireSession(request);
  if (session instanceof Response) return session;
  const barcode = new URL(request.url).searchParams.get("barcode") ?? "";
  const item = barcode ? await lookupMasterCatalog(barcode) : null;
  return ok({ item });
}
