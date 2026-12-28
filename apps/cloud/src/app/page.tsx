import { Landing } from "@/components/Landing";
import { listTariffPlans } from "@/lib/admin";
import { publicOffer } from "@/lib/offer";
import { yearOffer } from "@/lib/offer-store";

// цены и акция берутся из базы и видны сразу, без мигания и для поисковиков
export const dynamic = "force-dynamic";

export default async function HomePage() {
  const plans = (await listTariffPlans(true)).map(({ code, nameHy, nameRu, priceAmd, maxBranches, maxTerminals, extraTillAmd }) => ({
    code, nameHy, nameRu, priceAmd, maxBranches, maxTerminals, extraTillAmd,
  }));
  return <Landing plans={plans} offer={publicOffer(await yearOffer())} />;
}
