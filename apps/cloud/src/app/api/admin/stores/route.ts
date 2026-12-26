import { adminFromRequest, adminUnlinkTerminal, adminUpdateStore, inspectStore, listAdminStores } from "@/lib/admin";
import { handleDomain, ok, readJson } from "@/lib/api";

function deny() {
  return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
}

export async function GET(request: Request) {
  if (!adminFromRequest(request)) return deny();
  const storeId = new URL(request.url).searchParams.get("storeId");
  if (storeId) return ok(await inspectStore(storeId));
  return ok({ stores: await listAdminStores() });
}

export async function POST(request: Request) {
  if (!adminFromRequest(request)) return deny();
  try {
    const body = await readJson<{
      action?: string;
      storeId?: string;
      terminalId?: string;
      status?: "active" | "suspended";
      planId?: string;
      seatLimit?: number;
      maxBranches?: number | null;
      maxTerminals?: number | null;
      extendDays?: number;
    }>(request);
    if (!body.storeId) return deny();
    if (body.action === "unlink" && body.terminalId) {
      return ok({ terminal: await adminUnlinkTerminal(body.storeId, body.terminalId) });
    }
    return ok(await adminUpdateStore(body.storeId, body));
  } catch (error) {
    return handleDomain(error);
  }
}
