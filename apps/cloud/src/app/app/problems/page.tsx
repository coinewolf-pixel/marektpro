"use client";

import { ProblemList } from "@/components/ProblemList";
import { useLocale } from "@/components/LocaleProvider";

export default function ProblemsPage() {
  const { t } = useLocale();
  return (
    <div className="page">
      <h1>{t("app.problems")}</h1>
      <p className="muted">{t("problems.sub")}</p>
      <ProblemList source="/api/problems" />
    </div>
  );
}
