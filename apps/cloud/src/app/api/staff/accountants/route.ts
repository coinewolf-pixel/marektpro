import { closeAccess, openAccess, storeAccountants } from "@/lib/accountants";
import { handleDomain, ok, readJson } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { requireOwner } from "@/lib/rbac-http";

/** Бухгалтеры, которым владелец открыл магазин. */
export async function GET(request: Request) {
  const session = requireOwner(request);
  if (session instanceof Response) return session;
  return ok({ accountants: await storeAccountants(session.storeId) });
}

export async function POST(request: Request) {
  const session = requireOwner(request);
  if (session instanceof Response) return session;
  try {
    rateLimit(`accountant-invite:${session.storeId}`, 10, 60 * 60 * 1000);
    const { email = "" } = await readJson<{ email?: string }>(request);
    return ok(await openAccess(session.storeId, String(email)));
  } catch (error) {
    return handleDomain(error);
  }
}

export async function DELETE(request: Request) {
  const session = requireOwner(request);
  if (session instanceof Response) return session;
  await closeAccess(session.storeId, new URL(request.url).searchParams.get("email") ?? "");
  return ok({ ok: true });
}
