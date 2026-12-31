import { closeAccess, openAccess, storeAccountants, whoIs } from "@/lib/accountants";
import { handleDomain, ok, readJson } from "@/lib/api";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { requireOwner } from "@/lib/rbac-http";

/** Бухгалтеры, которым владелец открыл магазин. С `?id=482915`: чей это ID. */
export async function GET(request: Request) {
  const session = requireOwner(request);
  if (session instanceof Response) return session;
  const id = new URL(request.url).searchParams.get("id");
  if (id === null) return ok({ accountants: await storeAccountants(session.storeId) });
  try {
    // перебирать чужие ID не даём
    rateLimit(`accountant-id:${session.storeId}`, 30, 60 * 60 * 1000);
    rateLimit(`accountant-id-ip:${clientIp(request)}`, 60, 60 * 60 * 1000);
    return ok(await whoIs(session.storeId, id));
  } catch (error) {
    return handleDomain(error);
  }
}

export async function POST(request: Request) {
  const session = requireOwner(request);
  if (session instanceof Response) return session;
  try {
    rateLimit(`accountant-invite:${session.storeId}`, 10, 60 * 60 * 1000);
    const { id, email = "" } = await readJson<{ id?: string; email?: string }>(request);
    return ok(await openAccess(session.storeId, id ? { id: String(id) } : { email: String(email) }));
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
