import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AdminShell } from "@/components/admin/AdminShell";
import { ADMIN_COOKIE, readAdminSession } from "@/lib/admin";

export default async function AdminPanelLayout({ children }: { children: ReactNode }) {
  const admin = await readAdminSession((await cookies()).get(ADMIN_COOKIE)?.value);
  if (!admin) redirect("/admin/login");
  return <AdminShell email={admin.email}>{children}</AdminShell>;
}
