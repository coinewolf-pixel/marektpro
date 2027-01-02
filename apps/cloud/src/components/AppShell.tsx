"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { formatAmdAmount, hasPermission, type Permission, type Role } from "@marketpro/shared";
import { Icon, type IconName } from "./Icon";
import { useLocale } from "./LocaleProvider";
import { MakesOwn } from "./MakesOwn";
import { CompanySwitch } from "./CompanySwitch";
import { BackToTill, ProgramVersion, useProgram } from "@/components/ProgramWindow";
import { SiteRestart } from "./SiteRestart";
import { ShellFrame } from "./ShellFrame";
import { useUi } from "./UiProvider";
import { supportUrl } from "@/lib/contacts";
import { formatDate, formatDay } from "@/lib/format";
import type { CloudI18nKey } from "@/lib/i18n";

type NavLink = { href: string; key: CloudI18nKey; icon: IconName; perm: Permission; /** Только магазинам, которым раздел нужен. */ only?: "makesOwn" | "takesOrders" };

/** Кассир видит только кассу, кладовщик только товары и склад, владелец всё. */
const LINKS: NavLink[] = [
  { href: "/app", key: "app.dashboard", icon: "dashboard", perm: "shift_admin" },
  { href: "/app/pos", key: "app.pos", icon: "pos", perm: "pos" },
  { href: "/app/products", key: "app.products", icon: "products", perm: "stock" },
  { href: "/app/stock", key: "app.stock", icon: "stock", perm: "stock" },
  { href: "/app/production", key: "app.production", icon: "oven", perm: "stock", only: "makesOwn" },
  { href: "/app/orders", key: "app.orders", icon: "calendar", perm: "stock", only: "takesOrders" },
  { href: "/app/reports", key: "app.reports", icon: "reports", perm: "reports" },
  { href: "/app/discounts", key: "app.discounts", icon: "card", perm: "discounts" },
  { href: "/app/money", key: "app.money", icon: "cash", perm: "payables" },
  { href: "/app/suppliers", key: "app.suppliers", icon: "suppliers", perm: "cost_view" },
  { href: "/app/receipts", key: "app.receipts", icon: "receipts", perm: "pos_return" },
  { href: "/app/shifts", key: "app.shifts", icon: "shifts", perm: "shift_admin" },
  { href: "/app/journal", key: "app.journal", icon: "list", perm: "audit" },
  { href: "/app/problems", key: "app.problems", icon: "alert", perm: "shift_admin" },
  { href: "/app/staff", key: "app.staff", icon: "staff", perm: "staff" },
  { href: "/app/settings", key: "app.settings", icon: "settings", perm: "shift_admin" },
  { href: "/app/billing", key: "app.billing", icon: "billing", perm: "billing" },
];

/** Закрытое сообщение об акции не возвращается, пока не начнётся новая. */
const PROMO_KEY = "mp-promo-closed";

function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // браузер без хранилища: сообщение появится снова, это не мешает работе
  }
}

/** Роль из сессии показывает экран сразу; ответ сервера уточняет её, если владелец успел её сменить. */
export function AppShell({ initialRole, initialName, storeId, children }: {
  initialRole: Role;
  initialName: string;
  /** Бухгалтер с несколькими магазинами: какой открыт. У сотрудника магазина пусто. */
  storeId: string;
  children: ReactNode;
}) {
  const { t, locale } = useLocale();
  const { contacts } = useUi();
  const pathname = usePathname();
  const router = useRouter();
  const [role, setRole] = useState<Role>(initialRole);
  const [name, setName] = useState(initialName);
  const entry = storeId ? "/accountant" : "/login";
  const [suspended, setSuspended] = useState(false);
  const [billing, setBilling] = useState<{ status: string; endsAt: string; billNo: string | null } | null>(null);
  const [raise, setRaise] = useState<{ at: string; oldAmd: number; newAmd: number } | null>(null);
  /** null, пока сервер не ответил: прямую ссылку на раздел не перебиваем. */
  /** Разделы, которые нужны не каждому магазину; до ответа сервера не показываем. */
  const [extra, setExtra] = useState<{ makesOwn: boolean; takesOrders: boolean } | null>(null);
  const [promo, setPromo] = useState<{ percent: number; until: string; amountAmd: number; fullAmd: number } | null>(null);

  /** Сайт перезапускается или не отвечает база: вход действителен, нужно только подождать. */
  const [down, setDown] = useState(false);

  useEffect(() => {
    void fetch("/api/auth/me").catch(() => null).then(async (res) => {
      if (!res || res.status >= 500) return setDown(true);
      if (!res.ok) {
        router.replace(entry);
        return;
      }
      const data = (await res.json()) as { user: { role: Role; name: string }; suspended?: boolean; billing?: typeof billing; promo?: typeof promo; raise?: typeof raise; makesOwn?: boolean; takesOrders?: boolean };
      setExtra({ makesOwn: Boolean(data.makesOwn), takesOrders: Boolean(data.takesOrders) });
      setSuspended(Boolean(data.suspended));
      setBilling(data.billing ?? null);
      setRaise(data.raise ?? null);
      setPromo(data.promo && readStored(PROMO_KEY) !== data.promo.until ? data.promo : null);
      setRole(data.user.role);
      setName(data.user.name);
    });
  }, [router, entry]);

  async function logout() {
    await fetch(storeId ? "/api/accountant/logout" : "/api/auth/logout", { method: "POST" });
    router.push(entry);
  }

  const program = useProgram();
  // касса уже открыта рядом, в самой программе: вторая, из браузера, только путает
  const beside = program?.kind === "till";
  const allowed = LINKS.filter((link) => hasPermission(role, link.perm) && (!link.only || (extra ? extra[link.only] : pathname === link.href)) && !(beside && link.href === "/app/pos"));
  const links = allowed.map(({ href, key, icon }) => ({ href, icon, label: t(key) }));
  // чужой раздел (и общий адрес /app после входа) ведёт на первый свой: кассира на кассу, кладовщика к товарам
  const home = !allowed.some((link) => link.href === pathname) ? allowed[0]?.href : undefined;
  useEffect(() => {
    if (beside && pathname === "/app/pos") window.close();
    else if (home) router.replace(home);
  }, [beside, home, pathname, router]);

  if (down) return <SiteRestart server />;
  return (
    <ShellFrame
      links={links}
      brand="MarketPro"
      top={beside ? <BackToTill /> : undefined}
      user={storeId ? <span className="company-top"><CompanySwitch storeId={storeId} /></span> : name}
      back={storeId ? { href: "/accountant", label: t("acc.all") } : undefined}
      onLogout={() => void logout()}
      foot={
        <>
          {program ? <ProgramVersion program={program} /> : null}
          <a href={supportUrl(contacts)} title={t("app.support")} target="_blank" rel="noopener noreferrer">
            <Icon name="support" />
            <span>{t("app.support")}</span>
          </a>
        </>
      }
    >
      {storeId ? <div className="company-line"><CompanySwitch storeId={storeId} /></div> : null}
      {suspended && pathname !== "/app/billing" ? (
        <div className="card empty">
          <Icon name="alert" size={34} />
          <h2>{t("app.suspended")}</h2>
          <p>{t("app.suspendedText")}</p>
          {role === "owner" ? (
            <Link className="btn btn-primary" href="/app/billing">
              {t("app.billing")}
            </Link>
          ) : null}
          <a className="btn btn-ghost" href={supportUrl(contacts)} title={t("app.support")} target="_blank" rel="noopener noreferrer">
            {t("app.support")}
          </a>
        </div>
      ) : home ? null : (
        <>
          {billing && pathname !== "/app/billing" && pathname !== "/app/pos" ? (
            <Link className="banner warn remind" href="/app/billing">
              <span>
                {t(Date.parse(billing.endsAt) > Date.now() ? "remind.soon" : "remind.over")} <b>{formatDate(billing.endsAt)}</b>
              </span>
              <b>{t("remind.pay")}</b>
            </Link>
          ) : null}
          {raise && pathname !== "/app/pos" ? (
            <Link className="banner warn remind" href="/app/billing">
              <span>
                {t("price.notice").replace("{date}", formatDay(raise.at, locale)).replace("{new}", formatAmdAmount(raise.newAmd)).replace("{old}", formatAmdAmount(raise.oldAmd))}
              </span>
              {pathname === "/app/billing" ? null : <b>{t("price.payNow")}</b>}
            </Link>
          ) : null}
          {promo && pathname !== "/app/billing" && pathname !== "/app/pos" ? (
            <div className="banner promo-line">
              <Link href="/app/billing">
                <span className="tag ok">−{promo.percent}%</span>
                <span>
                  {t("promo.short").replace("{date}", formatDay(promo.until, locale)).replace("{p}", String(promo.percent))}:{" "}
                  <b>{t("promo.price").replace("{price}", formatAmdAmount(promo.amountAmd)).replace("{full}", formatAmdAmount(promo.fullAmd))}</b>
                </span>
              </Link>
              <button
                type="button"
                className="icon-btn"
                aria-label={t("common.close")}
                onClick={() => {
                  store(PROMO_KEY, promo.until);
                  setPromo(null);
                }}
              >
                <Icon name="close" size={18} />
              </button>
            </div>
          ) : null}
          <MakesOwn.Provider value={Boolean(extra?.makesOwn)}>{children}</MakesOwn.Provider>
        </>
      )}
    </ShellFrame>
  );
}
