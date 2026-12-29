import { LegalPage } from "@/components/LegalPage";
import { legalPlans } from "@/lib/legal-context";

export default async function DeleteAccountPage() {
  return <LegalPage kind="delete-account" {...await legalPlans()} />;
}
