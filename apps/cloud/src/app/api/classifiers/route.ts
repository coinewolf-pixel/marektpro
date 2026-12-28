import { searchClassifiers, suggestForName } from "@/lib/classifiers";
import { requireSession } from "@/lib/rbac-http";
import { ok } from "@/lib/api";

/** ?q= поиск по коду или словам, ?name=&nameRu= подсказка кода по названию товара. */
export async function GET(request: Request) {
  const session = requireSession(request);
  if (session instanceof Response) return session;
  const params = new URL(request.url).searchParams;
  const name = params.get("name");
  if (name !== null) return ok({ items: suggestForName(name, params.get("nameRu") ?? "") });
  return ok({ items: searchClassifiers(params.get("q") ?? "", 60) });
}
