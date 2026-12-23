import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { FuelBarChart } from "@/components/fuel/FuelCharts";
import { distanceUnitLabel, ratePerKmToPerDistance } from "@/lib/regional/distance";
import { formatAmounts } from "@/lib/regional/format";
import type { CostAnalytics } from "@/lib/costs/analytics";
import type { Money } from "@/lib/costs/money";
import type { DistanceUnit } from "@/lib/settings/types";

type Props = {
  analytics: CostAnalytics;
  locale: string;
  distanceUnit: DistanceUnit;
};

function Tile({ label, value }: { label: string; value: ReactNode }) {
  return (
    <Card>
      <CardContent className="p-5">
        <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          {label}
        </p>
        <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
      </CardContent>
    </Card>
  );
}

function AmountList({
  title,
  empty,
  rows,
}: {
  title: string;
  empty: string;
  rows: Array<{ key: string; label: string; value: string; detail?: string }>;
}) {
  return (
    <Card>
      <CardHeader>
        <h2 className="text-sm font-semibold">{title}</h2>
      </CardHeader>
      <CardContent className="space-y-2">
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{empty}</p>
        ) : (
          rows.map((row) => (
            <div key={row.key} className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-[35%] break-words">{row.label}</span>
              <span className="min-w-0 text-right font-medium tabular-nums">
                {row.value}
                {row.detail ? (
                  <span className="block text-xs font-normal text-muted-foreground">
                    {row.detail}
                  </span>
                ) : null}
              </span>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}

export async function CostDashboard({ analytics, locale, distanceUnit }: Props) {
  const t = await getTranslations("costs");
  const { currency } = analytics;
  const amounts = (list: Money[]) => formatAmounts(list, currency, locale);
  const mixed = analytics.byYear.some((y) => y.totals.some((m) => m.currency !== currency));

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Tile label={t("thisMonth")} value={amounts(analytics.thisMonth)} />
        <Tile label={t("twelveMonths")} value={amounts(analytics.twelveMonths)} />
        <Tile label={t("vehiclesTracked")} value={analytics.byVehicle.length} />
      </div>

      <Card>
        <CardHeader>
          <h2 className="text-sm font-semibold">{t("monthlyTrend")}</h2>
          {mixed ? (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t("mainCurrencyOnly", { currency })}
            </p>
          ) : null}
        </CardHeader>
        <CardContent>
          <FuelBarChart data={analytics.monthlyTrend} unit={` ${currency}`} />
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <AmountList
          title={t("byCategory")}
          empty={t("noData")}
          rows={analytics.byCategory.map((row) => ({
            key: row.category,
            label: t(`categories.${row.category}`),
            value: amounts(row.totals),
          }))}
        />
        <AmountList
          title={t("byVehicle")}
          empty={t("noData")}
          rows={analytics.byVehicle.map((row) => ({
            key: row.vehicleId,
            label: row.name,
            value: amounts(row.totals),
            detail: row.perKm
              ? t("perDistance", {
                  amount: amounts(
                    row.perKm.map((m) => ({
                      ...m,
                      cents: ratePerKmToPerDistance(m.cents, distanceUnit),
                    })),
                  ),
                  unit: distanceUnitLabel(distanceUnit),
                })
              : t("perDistanceUnknown"),
          }))}
        />
        <AmountList
          title={t("byYear")}
          empty={t("noData")}
          rows={analytics.byYear.map((row) => ({
            key: row.year,
            label: row.year,
            value: amounts(row.totals),
          }))}
        />
        <Card>
          <CardHeader>
            <h2 className="text-sm font-semibold">{t("includedTitle")}</h2>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p>{t("included")}</p>
            <p>{t("insuranceNote")}</p>
            {analytics.undatedModifications > 0 ? (
              <p>{t("undatedModifications", { count: analytics.undatedModifications })}</p>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
