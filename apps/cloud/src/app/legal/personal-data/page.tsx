import { LegalPage } from "@/components/LegalPage";
import { legalPlans } from "@/lib/legal-context";

export default async function PersonalDataPage() {
  return <LegalPage kind="personal-data" {...await legalPlans()} />;
}
