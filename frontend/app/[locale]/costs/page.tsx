import { getTranslations, setRequestLocale } from "next-intl/server";
import { PageHeader } from "@/components/layout/PageHeader";
import { CostDashboard } from "@/components/costs/CostDashboard";
import { getCurrentUserId } from "@/lib/auth/current-user";
import { Link } from "@/lib/i18n/navigation";
import { findPreferencesForUser } from "@/lib/repositories/preferences";
import { listAccessibleVehicles } from "@/lib/repositories/vehicles";
import { getCostAnalytics } from "@/lib/costs/analytics";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ vehicle?: string }>;
};

export default async function CostsPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const { vehicle: vehicleFilter } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("costs");
  const userId = await getCurrentUserId();
  const [analytics, vehicles, preferences] = await Promise.all([
    getCostAnalytics(userId, locale, vehicleFilter),
    listAccessibleVehicles(userId),
    findPreferencesForUser(userId),
  ]);
  // Without a filter only own vehicles count, so a shared one has to be selectable.
  const hasShared = vehicles.some((v) => v.ownerUserId !== userId);
  const filters = [
    { id: undefined, label: t("allVehicles") },
    ...vehicles.map((v) => ({
      id: v.id,
      label: [v.make, v.model].filter(Boolean).join(" ") || v.licensePlate || v.id,
    })),
  ];

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <PageHeader title={t("title")} subtitle={t("subtitle")} />
      {vehicles.length > 1 || hasShared || vehicleFilter ? (
        <nav aria-label={t("byVehicle")} className="flex flex-wrap gap-2">
          {filters.map((filter) => {
            const active = filter.id === vehicleFilter;
            return (
              <Link
                key={filter.id ?? "all"}
                href={filter.id ? `/costs?vehicle=${filter.id}` : "/costs"}
                aria-current={active ? "page" : undefined}
                className={`inline-flex min-h-9 items-center rounded-lg border px-3 text-sm ${
                  active
                    ? "border-accent bg-accent/10 font-medium text-foreground"
                    : "border-border text-muted-foreground hover:text-foreground"
                }`}
              >
                {filter.label}
              </Link>
            );
          })}
        </nav>
      ) : null}
      <CostDashboard
        analytics={analytics}
        locale={locale}
        distanceUnit={preferences.distanceUnit}
      />
    </div>
  );
}
