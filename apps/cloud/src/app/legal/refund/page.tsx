import { LegalPage } from "@/components/LegalPage";
import { legalPlans } from "@/lib/legal-context";

export default async function RefundPage() {
  return <LegalPage kind="refund" {...await legalPlans()} />;
}
