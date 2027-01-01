import { actAs } from "./audit";
import { currentStaffRole, isGuest } from "./staff-access";
import { STORE_SUSPENDED, isStoreSuspended } from "./store-status";
import { hasPermission, type Permission, type Role } from "@marketpro/shared";
import { readSession, SESSION_COOKIE, type SessionPayload } from "./session";

export function jsonError(message: string, status: number): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function sessionFromRequest(request: Request): SessionPayload | null {
  const auth = request.headers.get("authorization") ?? "";
  if (auth.startsWith("Bearer ")) {
    const bearer = readSession(auth.slice(7).trim());
    if (bearer) return bearer;
  }
  const cookie = request.headers.get("cookie") ?? "";
  const match = cookie.match(new RegExp(`(?:^|; )${SESSION_COOKIE}=([^;]+)`));
  const token = match?.[1] ? decodeURIComponent(match[1]) : null;
  return readSession(token);
}

/** `allowSuspended`: приостановленному магазину остаются вход и оплата, всё остальное закрыто. */
export function requireSession(request: Request, options: { allowSuspended?: boolean } = {}): SessionPayload | Response {
  const session = checkSession(request, options);
  // всё, что этот запрос изменит, журнал запишет на вошедшего
  if (!(session instanceof Response)) actAs({ id: session.userId, name: session.name });
  return session;
}

function checkSession(request: Request, options: { allowSuspended?: boolean }): SessionPayload | Response {
  const session = sessionFromRequest(request);
  if (!session) return jsonError("unauthorized", 401);
  if (!options.allowSuspended && isStoreSuspended(session.storeId)) {
    return new Response(JSON.stringify(STORE_SUSPENDED), { status: 403, headers: { "content-type": "application/json" } });
  }
  // доступ, который магазин закрыл, пропадает сразу, а не когда кончится сессия
  if (session.guest) return isGuest(session.storeId, session.userId) ? session : jsonError("unauthorized", 401);
  const role = currentStaffRole(session.storeId, session.userId);
  if (role === null) return jsonError("unauthorized", 401);
  return role && role !== session.role ? { ...session, role } : session;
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

export function requireOwner(request: Request, options: { allowSuspended?: boolean } = {}): SessionPayload | Response {
  const session = requireSession(request, options);
  if (session instanceof Response) return session;
  if (session.role !== "owner") return jsonError("forbidden", 403);
  return session;
}

export function requireStaffManager(request: Request): SessionPayload | Response {
  return requirePermission(request, "staff");
}

export function scopedBranchId(session: SessionPayload, requested?: string | null): string | null {
  if (session.role === "owner") return requested ?? "all";
  if (session.branchId) return session.branchId;
  return requested ?? null;
}

export function scopedTerminalId(session: SessionPayload, requested?: string | null): string | null {
  if (session.role === "cashier" && session.terminalId) return session.terminalId;
  if (session.role === "owner" || session.role === "manager") return requested ?? "all";
  return requested ?? session.terminalId ?? "all";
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
