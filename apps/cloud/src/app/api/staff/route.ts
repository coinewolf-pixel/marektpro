import { addStaff, listStaff, setStaffPin } from "@/lib/domain";
import { handleDomain, ok, readJson } from "@/lib/api";
import { requireStaffManager } from "@/lib/rbac-http";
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
    const body = await readJson<{ userId?: string; pin?: string }>(request);
    if (!body.userId || !body.pin) {
      return new Response(JSON.stringify({ error: "invalid_pin" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }
    const user = await setStaffPin(session.organizationId, body.userId, body.pin);
    return ok({ user });
  } catch (error) {
    return handleDomain(error);
  }
}
