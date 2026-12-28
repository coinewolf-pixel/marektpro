import { LegalPage } from "@/components/LegalPage";
import { legalPlans } from "@/lib/legal-context";

export default async function TermsPage() {
  return <LegalPage kind="terms" {...await legalPlans()} />;
}
