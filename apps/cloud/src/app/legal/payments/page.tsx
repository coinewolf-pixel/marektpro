import { LegalPage } from "@/components/LegalPage";
import { legalPlans } from "@/lib/legal-context";

export default async function PaymentsPage() {
  return <LegalPage kind="payments" {...await legalPlans()} />;
}
