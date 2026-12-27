import type { ReactNode } from "react";
import { LocaleProvider } from "@/components/LocaleProvider";
import { getLocale } from "@/lib/locale";
import "./globals.css";

export const metadata = {
  title: "MarketPro — marketpro.am",
  description: "Մանրածախ դրամարկղ, պահեստ և Հայաստանի 2027 ՀԴՄ համապատասխանություն · Розничная касса, склад и соответствие ՀԴՄ 2027",
};

export const viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#081122" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale}>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          href="https://fonts.googleapis.com/css2?family=Noto+Sans+Armenian:wght@400;600;700;800&family=Noto+Sans:wght@400;600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>
        <LocaleProvider initial={locale}>{children}</LocaleProvider>
      </body>
    </html>
  );
}
