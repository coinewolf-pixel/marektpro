import { hasPermission, type Permission, type Role } from "@marketpro/shared";
import { readSession, SESSION_COOKIE, type SessionPayload } from "./session";

export function jsonError(message: string, status: number): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function sessionFromRequest(request: Request): SessionPayload | null {
  const cookie = request.headers.get("cookie") ?? "";
  const match = cookie.match(new RegExp(`(?:^|; )${SESSION_COOKIE}=([^;]+)`));
  const token = match?.[1] ? decodeURIComponent(match[1]) : null;
  return readSession(token);
}

export function requireSession(request: Request): SessionPayload | Response {
  const session = sessionFromRequest(request);
  if (!session) return jsonError("unauthorized", 401);
  return session;
}

export function requirePermission(
  request: Request,
  permission: Permission
): SessionPayload | Response {
  const session = requireSession(request);
  if (session instanceof Response) return session;
  if (!hasPermission(session.role, permission)) return jsonError("forbidden", 403);
  return session;
}

export function requireOwner(request: Request): SessionPayload | Response {
  const session = requireSession(request);
  if (session instanceof Response) return session;
  if (session.role !== "owner") return jsonError("forbidden", 403);
  return session;
}

export function stripCost<T extends { costPriceAmd?: number | null }>(
  role: Role,
  product: T
): T {
  if (hasPermission(role, "cost_view")) return product;
  const copy = { ...product };
  delete copy.costPriceAmd;
  return copy;
}
