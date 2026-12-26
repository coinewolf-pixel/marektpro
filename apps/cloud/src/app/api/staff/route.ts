import { addStaff, listStaff } from "@/lib/domain";
import { handleDomain, ok, readJson } from "@/lib/api";
import { requireOwner } from "@/lib/rbac-http";
import type { Role } from "@marketpro/shared";

export async function GET(request: Request) {
  const session = requireOwner(request);
  if (session instanceof Response) return session;
  return ok({ staff: listStaff(session.organizationId) });
}

export async function POST(request: Request) {
  const session = requireOwner(request);
  if (session instanceof Response) return session;
  try {
    const body = await readJson<{
      name: string;
      phone?: string;
      email?: string;
      password: string;
      role: Role;
    }>(request);
    const user = await addStaff(session.organizationId, session.storeId, body);
    return ok({ user });
  } catch (error) {
    return handleDomain(error);
  }
}
