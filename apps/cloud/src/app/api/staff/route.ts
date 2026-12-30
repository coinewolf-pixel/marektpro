import { addStaff, assertStaffManaged, listStaff, ownerOnlyRole, removeStaff, setStaffPin, setStaffRole } from "@/lib/domain";
import { passwordLink } from "@/lib/password-reset";
import { handleDomain, ok, readJson } from "@/lib/api";
import { jsonError, requireStaffManager } from "@/lib/rbac-http";
import type { Role } from "@marketpro/shared";

export async function GET(request: Request) {
  const session = requireStaffManager(request);
  if (session instanceof Response) return session;
  return ok({ staff: await listStaff(session.organizationId) });
}

export async function POST(request: Request) {
  const session = requireStaffManager(request);
  if (session instanceof Response) return session;
  try {
    const body = await readJson<{
      name: string;
      phone?: string;
      email?: string;
      password: string;
      pin?: string;
      role: Role;
      branchId?: string;
      terminalId?: string;
    }>(request);
    if (ownerOnlyRole(body.role) && session.role !== "owner") return jsonError("forbidden", 403);
    const user = await addStaff(session.organizationId, session.storeId, body);
    return ok({ user });
  } catch (error) {
    return handleDomain(error);
  }
}

export async function PATCH(request: Request) {
  const session = requireStaffManager(request);
  if (session instanceof Response) return session;
  try {
    const body = await readJson<{ userId?: string; pin?: string; role?: Role; passwordLink?: boolean }>(request);
    if (body.userId && body.passwordLink) {
      await assertStaffManaged(session, body.userId);
      return ok(await passwordLink(body.userId));
    }
    if (!body.userId || (!body.pin && !body.role)) return jsonError("invalid_pin", 400);
    const user = body.role ? await setStaffRole(session, body.userId, body.role) : await setStaffPin(session, body.userId, body.pin!);
    return ok({ user });
  } catch (error) {
    return handleDomain(error);
  }
}

export async function DELETE(request: Request) {
  const session = requireStaffManager(request);
  if (session instanceof Response) return session;
  try {
    return ok(await removeStaff(session, new URL(request.url).searchParams.get("id") ?? ""));
  } catch (error) {
    return handleDomain(error);
  }
}
