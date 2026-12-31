import type { ReactNode } from "react";
import { LocaleProvider } from "@/components/LocaleProvider";
import { BackToTillCorner } from "@/components/ProgramWindow";
import { UiProvider } from "@/components/UiProvider";
import { idramConfig } from "@/lib/idram";
import { getLocale } from "@/lib/locale";
import { siteContacts } from "@/lib/site-contacts";
import { getUiPrefs } from "@/lib/ui-prefs";
import "@marketpro/camera/src/camera.css";
import "./globals.css";

export const metadata = {
  title: "MarketPro — marketpro.am",
  description: "Մանրածախ դրամարկղ, պահեստ և Հայաստանի 2027 ՀԴՄ համապատասխանություն · Розничная касса, склад и правила ՀԴՄ 2027",
};

export async function generateViewport() {
  const { theme } = await getUiPrefs();
  return { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: theme === "light" ? "#f3f6fc" : "#081122" };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  const { theme, menuMini } = await getUiPrefs();
  // база могла не ответить в минуту обновления: из-за логотипов оплаты сайт закрываться не должен
  const [contacts, payOnline] = await Promise.all([siteContacts(), idramConfig().then((idram) => idram.enabled, () => false)]);
  return (
    <html lang={locale} data-theme={theme}>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          href="https://fonts.googleapis.com/css2?family=Noto+Sans+Armenian:wght@400;600;700;800&family=Noto+Sans:wght@400;600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>
        <LocaleProvider initial={locale}>
          <UiProvider theme={theme} menuMini={menuMini} contacts={contacts} payOnline={payOnline}>
            {children}
            <BackToTillCorner />
          </UiProvider>
        </LocaleProvider>
      </body>
    </html>
  );
}
