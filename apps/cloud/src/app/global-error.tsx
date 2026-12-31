"use client";

import { SiteRestart } from "@/components/SiteRestart";

/** Не загрузился сам каркас страницы. */
export default function SiteError({ error }: { error: Error & { digest?: string } }) {
  return (
    <html lang="hy">
      <body style={{ margin: 0 }}>
        <SiteRestart digest={error.digest} />
      </body>
    </html>
  );
}
