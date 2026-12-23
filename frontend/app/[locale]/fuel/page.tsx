import { getTranslations, setRequestLocale } from "next-intl/server";
import { PageHeader } from "@/components/layout/PageHeader";
import { MainContentWidth } from "@/components/layout/MainContentWidth";
import { FuelAnalyticsPanel } from "@/components/fuel/FuelAnalyticsPanel";
import { FuelLibrary } from "@/components/fuel/FuelLibrary";
import { computeFuelAnalytics } from "@/lib/fuel/analytics";
import { getFuelPageData } from "@/lib/services/fuel";
import { listReceipts } from "@/lib/repositories/documents";
import { listVehicleOptions } from "@/lib/repositories/vehicles";
import { findPreferencesForUser } from "@/lib/repositories/preferences";
import { getCurrentUserId } from "@/lib/auth/current-user";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ vehicle?: string }>;
};

export default async function FuelPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const { vehicle: vehicleFilter } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("fuel");

  const ownerUserId = await getCurrentUserId();
  const [{ entries }, vehicles, preferences, receipts] = await Promise.all([
    getFuelPageData(vehicleFilter),
    listVehicleOptions(ownerUserId),
    findPreferencesForUser(ownerUserId),
    listReceipts(ownerUserId, "fuelEntryId", vehicleFilter),
  ]);

  // Totals cover the user's own vehicles; a shared one counts when it is selected.
  const ownIds = new Set(vehicles.filter((v) => v.isOwner).map((v) => v.id));
  const analytics = computeFuelAnalytics(
    vehicleFilter ? entries : entries.filter((entry) => ownIds.has(entry.vehicleId)),
    preferences.currency,
  );

  return (
    <MainContentWidth className="space-y-6">
      <PageHeader title={t("title")} subtitle={t("subtitle")} />
      <FuelAnalyticsPanel analytics={analytics} />
      <FuelLibrary
        entries={entries}
        vehicles={vehicles}
        defaultVehicleId={vehicleFilter}
        receipts={receipts}
      />
    </MainContentWidth>
  );
}
