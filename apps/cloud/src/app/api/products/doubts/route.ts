import { ok } from "@/lib/api";
import { doubtForName } from "@/lib/classifiers";
import { listProducts } from "@/lib/domain";
import { requirePermission } from "@/lib/rbac-http";

/** Название и код меняются редко, а списки открывают часто: ответ по каждой паре считается один раз. */
const known = new Map<string, boolean>();
const KEEP = 50_000;
const PAUSE_EVERY = 40;

/** Товары магазина, у которых код ԱՏԳ не подходит к названию. */
export async function GET(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  if (known.size > KEEP) known.clear();
  const ids: string[] = [];
  let fresh = 0;
  for (const { id, adgCode, nameHy, nameRu } of await listProducts(session.storeId)) {
    const key = JSON.stringify([adgCode, nameHy, nameRu]);
    let doubtful = known.get(key);
    if (doubtful === undefined) {
      doubtful = doubtForName(adgCode, nameHy, nameRu) !== null;
      known.set(key, doubtful);
      // тысяча новых товаров считается около секунды: другие запросы в это время не ждут
      if (++fresh % PAUSE_EVERY === 0) await new Promise((next) => setImmediate(next));
    }
    if (doubtful) ids.push(id);
  }
  return ok({ ids });
}
