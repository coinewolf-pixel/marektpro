import { getStore, listStoreBranches, loginUser, tillsForDevice } from "@/lib/domain";
import { handleDomain, ok, readJson } from "@/lib/api";
import { isValidEmail } from "@/lib/email";
import { clientIp, rateLimit, rateLimitClear } from "@/lib/rate-limit";
import { signSession } from "@/lib/session";
import { assertStoreActive } from "@/lib/store-status";

export async function POST(request: Request) {
  try {
    const body = await readJson<{ loginId?: string; email?: string; password?: string; deviceId?: string }>(request);
    const loginId = (body.email || body.loginId || "").trim();
    if (!isValidEmail(loginId) || !body.password) {
      return new Response(JSON.stringify({ error: isValidEmail(loginId) ? "invalid_credentials" : "invalid_email" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }
    rateLimit(`login-ip:${clientIp(request)}`, 60, 10 * 60 * 1000);
    rateLimit(`login:${loginId.toLowerCase()}`, 10, 10 * 60 * 1000);
    const user = await loginUser(loginId, body.password);
    rateLimitClear(`login:${loginId.toLowerCase()}`);
    const store = await getStore(user.storeId);
    if (!store) {
      return new Response(JSON.stringify({ error: "store_missing" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      });
    }
    assertStoreActive(store);
    if (user.role === "accountant") {
      return new Response(
        JSON.stringify({ error: "forbidden", messageHy: "Հաշվապահի հաշիվը բացվում է marketpro.am կայքում, դրամարկղում այն չի աշխատում։", messageRu: "Вход бухгалтера открывается на сайте marketpro.am, на кассе он не работает." }),
        { status: 403, headers: { "content-type": "application/json" } }
      );
    }
    const token = signSession({
      userId: user.id,
      organizationId: user.organizationId,
      storeId: user.storeId,
      role: user.role,
      name: user.name,
      branchId: user.branchId,
      terminalId: user.terminalId,
      exp: Date.now() + 14 * 86400000,
    });
    const terminals = (await tillsForDevice(store.id, body.deviceId)).map((terminal) => ({
      id: terminal.id,
      publicId: terminal.publicId,
      name: terminal.name,
      branchId: terminal.branchId,
      status: terminal.status,
      deviceId: terminal.deviceId,
    }));
    return ok({
      token,
      user,
      store: { id: store.id, publicId: store.publicId, name: store.name },
      branches: (await listStoreBranches(store.id)).map((branch) => ({
        id: branch.id,
        publicId: branch.publicId,
        name: branch.name,
      })),
      terminals,
      deviceId: body.deviceId ?? null,
    });
  } catch (error) {
    return handleDomain(error);
  }
}
