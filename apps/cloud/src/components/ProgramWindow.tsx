"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useLocale } from "@/components/LocaleProvider";
import { Icon } from "@/components/Icon";
import { feedVersion, isNewer, programFeed, programOf, type Program } from "@/lib/program";

/** null: обычный браузер. Узнаём после загрузки: сервер рисует страницу одинаково для всех. */
export function useProgram(): Program | null {
  const [program, setProgram] = useState<Program | null>(null);
  useEffect(() => setProgram(programOf(navigator.userAgent)), []);
  return program;
}

/** Кабинет в программе открывается отдельным окном поверх кассы: закрыли его, и снова касса. */
export function BackToTill() {
  const { t } = useLocale();
  return (
    <button type="button" className="back-till" title={t("program.back")} onClick={() => window.close()}>
      <Icon name="pos" />
      <span>{t("program.back")}</span>
    </button>
  );
}

/** Вход, документы, главная: меню кабинета здесь нет, а выход в кассу нужен и отсюда. */
export function BackToTillCorner() {
  const pathname = usePathname();
  const program = useProgram();
  if (program?.kind !== "till" || pathname === "/app" || pathname.startsWith("/app/")) return null;
  return (
    <div className="back-corner">
      <BackToTill />
    </div>
  );
}

/** Какая версия стоит и последняя ли она. */
export function ProgramVersion({ program }: { program: Program }) {
  const { t } = useLocale();
  const [latest, setLatest] = useState<string | null>(null);
  useEffect(() => {
    void fetch(programFeed(program.kind))
      .then((res) => (res.ok ? res.text() : ""))
      .then((yml) => setLatest(feedVersion(yml)), () => undefined);
  }, [program.kind]);
  if (!program.version) return null;
  const old = latest !== null && isNewer(latest, program.version);
  return (
    <div className="program-version" role="status">
      <b>{t("program.version").replace("{v}", program.version)}</b>
      {latest === null ? null : old ? <span className="warn-text">{t("program.old").replace("{v}", latest)}</span> : <span>{t("program.latest")}</span>}
    </div>
  );
}
