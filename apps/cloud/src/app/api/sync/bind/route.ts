import { bindTerminal, getStoreByToken, listStoreBranches } from "@/lib/domain";
import { handleDomain, ok, readJson } from "@/lib/api";

export async function POST(request: Request) {
  try {
    const auth = request.headers.get("authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : request.headers.get("x-store-token");
    const store = token ? await getStoreByToken(token) : undefined;
    if (!store) {
      return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
    }
    const body = await readJson<{
      deviceId?: string;
      branchId?: string;
      terminalId?: string;
      terminalToken?: string;
    }>(request);
    const terminal = await bindTerminal({
      storeId: store.id,
      deviceId: body.deviceId ?? "",
      branchId: body.branchId ?? "",
      terminalId: body.terminalId,
      terminalToken: body.terminalToken,
    });
    return ok({
      store: { id: store.id, publicId: store.publicId, name: store.name },
      terminal,
      branches: await listStoreBranches(store.id),
    });
  } catch (error) {
    return handleDomain(error);
  }
}
