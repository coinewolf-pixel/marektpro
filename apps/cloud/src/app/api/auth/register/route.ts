import { registerStore } from "@/lib/domain";
import { handleDomain, ok, readJson } from "@/lib/api";
import { sessionCookieOptions, SESSION_COOKIE, signSession } from "@/lib/session";

export async function POST(request: Request) {
  try {
    const body = await readJson<{
      storeName: string;
      ownerName: string;
      phone?: string;
      email?: string;
      password: string;
      taxRegime: "turnover" | "vat" | "micro";
      defaultDep: number;
      tin?: string;
      consent: boolean;
      industries?: string[];
      allIndustries?: boolean;
    }>(request);
    const result = await registerStore(body);
    const token = signSession({
      userId: result.user.id,
      organizationId: result.organizationId,
      storeId: result.storeId,
      role: result.user.role,
      name: result.user.name,
      branchId: result.user.branchId,
      terminalId: result.user.terminalId,
      exp: Date.now() + 14 * 86400000,
    });
    const response = ok({ user: result.user });
    response.headers.append(
      "set-cookie",
      `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${sessionCookieOptions().maxAge}`
    );
    return response;
  } catch (error) {
    return handleDomain(error);
  }
}
