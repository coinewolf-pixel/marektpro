"use client";

import { SiteRestart } from "@/components/SiteRestart";

export default function PageError({ error }: { error: Error & { digest?: string } }) {
  return <SiteRestart digest={error.digest} />;
}
