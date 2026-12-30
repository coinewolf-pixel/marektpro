import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { getServerSession } from "@/lib/auth-server";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await getServerSession();
  if (!session) redirect("/login");
  return <AppShell initialRole={session.role} initialName={session.name} storeId={session.guest ? session.storeId : ""}>{children}</AppShell>;
}
