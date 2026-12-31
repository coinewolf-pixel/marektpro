import { adminFromRequest } from "@/lib/admin";
import { ok } from "@/lib/api";
import { doubtForName, isOfficialAtgGoodsCode, searchClassifiers, suggestForName } from "@/lib/classifiers";
import { jsonError } from "@/lib/rbac-http";

/** То же, что /api/classifiers, но для администратора. Общая база хранит только товары, поэтому коды услуг не предлагаем. */
export async function GET(request: Request) {
  if (!(await adminFromRequest(request))) return jsonError("forbidden", 403);
  const params = new URL(request.url).searchParams;
  const name = params.get("name");
  const code = params.get("code");
  if (name !== null && code) return ok({ items: [doubtForName(code, name, params.get("nameRu") ?? "")].filter((hit) => hit !== null) });
  const items = name === null ? searchClassifiers(params.get("q") ?? "", 60) : suggestForName(name, params.get("nameRu") ?? "");
  return ok({ items: items.filter((hit) => isOfficialAtgGoodsCode(hit.code)) });
}
