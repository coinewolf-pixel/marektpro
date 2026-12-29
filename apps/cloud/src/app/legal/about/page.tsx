import { LegalPage } from "@/components/LegalPage";
import { legalPlans } from "@/lib/legal-context";

export default async function AboutPage() {
  return <LegalPage kind="about" {...await legalPlans()} />;
}
