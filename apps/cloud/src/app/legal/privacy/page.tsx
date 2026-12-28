import { LegalPage } from "@/components/LegalPage";
import { legalPlans } from "@/lib/legal-context";

export default async function PrivacyPage() {
  return <LegalPage kind="privacy" {...await legalPlans()} />;
}
