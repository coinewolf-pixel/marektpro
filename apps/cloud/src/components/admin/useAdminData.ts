"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useLocale } from "@/components/LocaleProvider";
import type { AdminPayment, AdminStore } from "@/lib/admin";
import type { SiteContacts } from "@/lib/contacts";
import { DEFAULT_OFFER, type YearOffer } from "@/lib/offer";
import type { IdramStatus } from "@/lib/idram";
import type { MailStatus } from "@/lib/mailer";
import type { BotStatus } from "@/lib/telegram-bot";
import type { TariffPlan } from "@/lib/types";
import type { CloudI18nKey } from "@/lib/i18n";

export type AdminPlan = Pick<TariffPlan, "id" | "code" | "nameHy" | "nameRu" | "priceAmd" | "maxBranches" | "maxTerminals" | "extraTillAmd" | "nextPriceAmd" | "nextExtraTillAmd" | "nextPriceAt" | "isActive" | "sortOrder">;

/** Коды ошибок сервера, у которых есть перевод; остальные показываем общей фразой. */
const KNOWN_ERRORS = [
  "invalid_months", "invalid_amount", "invalid_method", "invalid_plan", "invalid_limit", "delete_name", "invoice_closed", "file_required", "empty_file",
  "invalid_classifier", "barcode_taken", "invalid_offer", "invalid_tills", "idram_account", "idram_secret",
  "mail_host", "mail_user", "mail_login", "mail_connect", "mail_off", "mail_no_address", "mail_failed", "statement_format", "mail_inbox", "mail_text", "mail_too_big", "refund_changed",
] as const;
const BOT_ERRORS = ["telegram_token", "telegram_unreachable", "telegram_refused", "telegram_not_linked"] as const;

/** Настройки платформы: контакты сайта, бот, счета и Idram. */
export interface PlatformSettings {
  contacts: SiteContacts;
  bot: BotStatus | null;
  billing: { enabled: boolean; suspend: boolean; mail: boolean };
  idram: IdramStatus;
  mail: MailStatus;
  newYear: boolean;
}

export function useAdminApi() {
  const { t, locale } = useLocale();
  const router = useRouter();
  /** Возвращает ответ или бросает ошибку с готовым текстом для человека. */
  return useCallback(
    async <T,>(url: string, body?: unknown, method?: "DELETE"): Promise<T> => {
      let res: Response;
      try {
        res = await fetch(url, {
          method: method ?? (body === undefined ? "GET" : "POST"),
          ...(body instanceof FormData ? { body } : body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
        });
      } catch {
        throw new Error(t("error.network"));
      }
      if (res.ok) return (await res.json()) as T;
      const data = (await res.json().catch(() => ({}))) as { error?: string; messageHy?: string; messageRu?: string };
      if (res.status === 403) router.replace("/admin/login");
      const known = KNOWN_ERRORS.find((code) => code === data.error);
      const bot = BOT_ERRORS.find((code) => code === data.error);
      const key = known ? `admin.err.${known}` : bot ? `bot.err.${bot}` : "common.error";
      throw new Error((locale === "hy" ? data.messageHy : data.messageRu) || t(key as CloudI18nKey));
    },
    [locale, router, t]
  );
}

export function useAdminData() {
  const api = useAdminApi();
  const [stores, setStores] = useState<AdminStore[] | null>(null);
  const [payments, setPayments] = useState<AdminPayment[]>([]);
  const [plans, setPlans] = useState<AdminPlan[]>([]);
  const [offer, setOffer] = useState<YearOffer>(DEFAULT_OFFER);
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    try {
      const [main, money] = await Promise.all([
        api<{ stores: AdminStore[]; plans: AdminPlan[]; offer: YearOffer }>("/api/admin/stores"),
        api<{ payments: AdminPayment[] }>("/api/admin/payments"),
      ]);
      setStores(main.stores);
      setPlans(main.plans);
      setOffer(main.offer);
      setPayments(money.payments);
      setError("");
    } catch (err) {
      setError((err as Error).message);
    }
  }, [api]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { stores, payments, plans, offer, error, setError, reload, api };
}

const DAY = 86_400_000;

export function daysLeft(iso: string): number {
  return Math.ceil((Date.parse(iso) - Date.now()) / DAY);
}

/** Касса спрашивает сайт каждые 15 секунд; две минуты тишины значат, что она выключена. */
export function isOnline(lastSeenAt: string | null): boolean {
  return Boolean(lastSeenAt) && Date.now() - Date.parse(lastSeenAt!) < 2 * 60_000;
}

export type StoreState = "suspended" | "active" | "trial" | "grace" | "expired";

export function storeState(store: AdminStore): StoreState {
  return store.status === "suspended" ? "suspended" : store.subscription.status;
}

export const STATE_TAG: Record<StoreState, string> = {
  active: "tag ok",
  trial: "tag",
  grace: "tag warn",
  expired: "tag bad",
  suspended: "tag bad",
};
