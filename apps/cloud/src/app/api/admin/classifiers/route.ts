import { adminFromRequest } from "@/lib/admin";
import { ok } from "@/lib/api";
import { isOfficialAtgGoodsCode, searchClassifiers } from "@/lib/classifiers";
import { jsonError } from "@/lib/rbac-http";

/** Общая база хранит только товары, поэтому коды услуг не предлагаем. */
export async function GET(request: Request) {
  if (!adminFromRequest(request)) return jsonError("forbidden", 403);
  const q = new URL(request.url).searchParams.get("q") ?? "";
  return ok({ items: q.trim() ? searchClassifiers(q, 20).filter((hit) => isOfficialAtgGoodsCode(hit.code)).slice(0, 8) : [] });
}
