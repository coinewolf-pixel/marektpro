import {
  createBranch,
  getSettingsBundle,
  unlinkTerminal,
  updateBranch,
  updateSettings,
} from "@/lib/domain";
import { handleDomain, ok, readJson } from "@/lib/api";
import { requireOwner, requirePermission } from "@/lib/rbac-http";

export async function GET(request: Request) {
  const session = requirePermission(request, "shift_admin");
  if (session instanceof Response) return session;
  return ok(await getSettingsBundle(session.storeId));
}

export async function POST(request: Request) {
  const session = requirePermission(request, "shift_admin");
  if (session instanceof Response) return session;
  try {
    const body = await readJson<Record<string, unknown>>(request);
    if (body.action === "createBranch") {
      const owner = requireOwner(request);
      if (owner instanceof Response) return owner;
      const created = await createBranch(session.storeId, {
        name: String(body.name ?? ""),
        address: String(body.address ?? ""),
        phone: body.phone ? String(body.phone) : undefined,
        hdmHost: body.hdmHost ? String(body.hdmHost) : undefined,
        hdmPort: body.hdmPort ? Number(body.hdmPort) : undefined,
      });
      return ok(created);
    }
    if (body.action === "updateBranch") {
      return ok({
        branch: await updateBranch(session.storeId, String(body.branchId ?? ""), {
          name: body.name ? String(body.name) : undefined,
          address: body.address ? String(body.address) : undefined,
          phone: body.phone !== undefined ? String(body.phone) : undefined,
          hdmHost: body.hdmHost !== undefined ? String(body.hdmHost) : undefined,
          hdmPort: body.hdmPort !== undefined ? Number(body.hdmPort) : undefined,
          hdmCrn: body.hdmCrn !== undefined ? String(body.hdmCrn) : undefined,
          useExtPOS: body.useExtPOS !== undefined ? Boolean(body.useExtPOS) : undefined,
        }),
      });
    }
    if (body.action === "unlinkTerminal") {
      const owner = requireOwner(request);
      if (owner instanceof Response) return owner;
      return ok({ terminal: await unlinkTerminal(session.storeId, String(body.terminalId ?? "")) });
    }
    const result = await updateSettings(session.storeId, body as never);
    return ok(result);
  } catch (error) {
    return handleDomain(error);
  }
}
