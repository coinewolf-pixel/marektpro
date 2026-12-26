import { searchClassifiers } from "@/lib/classifiers";
import { requireSession } from "@/lib/rbac-http";
import { ok } from "@/lib/api";

export async function GET(request: Request) {
  const session = requireSession(request);
  if (session instanceof Response) return session;
  const url = new URL(request.url);
  const q = url.searchParams.get("q") ?? "";
  return ok({ items: searchClassifiers(q, 25) });
}
