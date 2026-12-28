import { LegalPage } from "@/components/LegalPage";
import { legalPlans } from "@/lib/legal-context";

export default async function OfferPage() {
  return <LegalPage kind="offer" {...await legalPlans()} />;
}
