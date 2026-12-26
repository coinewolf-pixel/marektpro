import { bindTerminal, getStore, listStoreBranches, listStoreTerminals } from "@/lib/domain";
import { handleDomain, ok, readJson } from "@/lib/api";
import { requireSession } from "@/lib/rbac-http";

export async function POST(request: Request) {
  const session = requireSession(request);
  if (session instanceof Response) return session;
  try {
    const store = await getStore(session.storeId);
    if (!store) {
      return new Response(JSON.stringify({ error: "store_missing" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      });
    }
    const body = await readJson<{ deviceId?: string; branchId?: string; terminalId?: string }>(request);
    const terminals = await listStoreTerminals(store.id);
    const branches = await listStoreBranches(store.id);
    let branchId = body.branchId ?? "";
    let terminalId = body.terminalId;
    if (!terminalId && terminals.length === 1) {
      terminalId = terminals[0]!.id;
      branchId = branchId || terminals[0]!.branchId;
    }
    if (!branchId && branches.length === 1) branchId = branches[0]!.id;
    const terminal = await bindTerminal({
      storeId: store.id,
      deviceId: body.deviceId ?? "",
      branchId,
      terminalId,
    });
    return ok({
      store: { id: store.id, publicId: store.publicId, name: store.name, syncToken: store.syncToken },
      syncToken: store.syncToken,
      terminal,
      branches,
    });
  } catch (error) {
    return handleDomain(error);
  }
}
