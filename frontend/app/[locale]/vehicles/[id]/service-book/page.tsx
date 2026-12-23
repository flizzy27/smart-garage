import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { PageHeader } from "@/components/layout/PageHeader";
import { PrintButton } from "@/components/vehicles/PrintButton";
import { getCurrentUserId } from "@/lib/auth/current-user";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/lib/i18n/routing";
import { formatCalendarDate, todayIsoDate } from "@/lib/regional/date";
import { formatCurrency, formatDistance } from "@/lib/regional/format";
import { listInspectionsForVehicle } from "@/lib/repositories/inspections";
import { listAllRecordsForOwner } from "@/lib/repositories/maintenance-records";
import { listOdometerLogsForOwner } from "@/lib/repositories/odometer";
import { findPreferencesForUser } from "@/lib/repositories/preferences";
import { getVehicleForCurrentUser } from "@/lib/services/vehicles";
import { getVehicleDisplayName, serializeVehicle } from "@/lib/vehicles/serialize";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ costs?: string }>;
};

/** Printable record of a vehicle for its buyer. Private remarks are left out. */
export default async function ServiceBookPage({ params, searchParams }: Props) {
  const { locale, id } = await params;
  const showCosts = (await searchParams).costs === "1";
  setRequestLocale(locale);

  const record = await getVehicleForCurrentUser(id);
  if (!record) notFound();

  const userId = await getCurrentUserId();
  const [t, tVehicle, tItems, services, inspections, readings, settings] = await Promise.all([
    getTranslations("serviceBook"),
    getTranslations("vehicles"),
    getTranslations("maintenance.items"),
    listAllRecordsForOwner(userId, locale as Locale, 10_000, { vehicleId: id }),
    listInspectionsForVehicle(id, userId),
    listOdometerLogsForOwner(userId, id),
    findPreferencesForUser(userId),
  ]);

  const vehicle = serializeVehicle(record);
  const specs = { ...vehicle.factorySpecs, ...definedOnly(vehicle.currentSpecs) };
  const day = (value: Date | string) => formatCalendarDate(value, locale, { dateStyle: "medium" });
  const distance = (km: number | null) =>
    km == null ? "–" : formatDistance(km, locale, settings.distanceUnit);

  const facts: [field: string, label: string, value: string | number | null | undefined][] = [
    ["productionYear", tVehicle("form.year"), vehicle.productionYear ?? vehicle.year],
    ["variant", tVehicle("form.variant"), vehicle.variantName],
    ["engineDescription", tVehicle("form.engineDescription"), specs.engineDescription],
    ["engineCode", tVehicle("form.engineCode"), specs.engineCode],
    ["powerPs", tVehicle("form.powerPs"), specs.powerPs],
    ["fuelType", tVehicle("form.fuelType"), specs.fuelType && tVehicle(`fuelTypes.${specs.fuelType}`)],
    ["color", tVehicle("form.color"), vehicle.color],
    ["licensePlate", tVehicle("form.licensePlate"), vehicle.licensePlate],
    ["vin", tVehicle("form.vin"), vehicle.vin],
    ["hsn", tVehicle("form.hsn"), vehicle.hsn],
    ["tsn", tVehicle("form.tsn"), vehicle.tsn],
    ["currentOdometerKm", tVehicle("form.mileage"), distance(vehicle.currentOdometerKm)],
  ];
  const shownFacts = facts.filter(
    ([field, , value]) => value && !settings.hiddenVehicleFields.includes(field),
  );

  return (
    <div className="print-sheet mx-auto w-full max-w-4xl space-y-8 text-sm text-foreground">
      <PageHeader
        title={t("title", { vehicle: getVehicleDisplayName(vehicle) })}
        subtitle={t("asOf", { date: day(todayIsoDate(settings.timezone)) })}
        action={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <Link
              href={`/vehicles/${id}`}
              className="inline-flex min-h-11 items-center px-2 font-medium text-accent hover:underline"
            >
              {t("back")}
            </Link>
            <Link
              href={`/vehicles/${id}/service-book${showCosts ? "" : "?costs=1"}`}
              replace
              className="inline-flex min-h-11 items-center px-2 font-medium text-accent hover:underline"
            >
              {showCosts ? t("hideCosts") : t("showCosts")}
            </Link>
            <PrintButton label={t("print")} />
          </div>
        }
      />

      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 print:grid-cols-3">
        {shownFacts.map(([field, label, value]) => (
          <div key={field} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="break-words font-medium">{value}</dd>
          </div>
        ))}
      </dl>

      <Table
        title={t("services")}
        empty={t("noServices")}
        head={[
          t("date"),
          tVehicle("form.mileage"),
          t("work"),
          t("vendor"),
          ...(showCosts ? [t("cost")] : []),
        ]}
        rows={services.map((service) => [
          day(service.performedAt),
          distance(service.odometerKm),
          <div key="work">
            <p className="font-medium">{service.serviceName}</p>
            {service.items.map((item) => (
              <p key={item.id} className="text-xs text-muted-foreground">
                {[
                  item.name?.trim() || tItems(`categories.${item.category}`),
                  item.brand,
                  item.productName,
                  item.specification,
                  item.partNumber,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            ))}
          </div>,
          service.vendorName ?? "–",
          ...(showCosts ? [formatCurrency(service.costCents, service.currency, locale)] : []),
        ])}
      />

      <Table
        title={t("inspections")}
        empty={t("noInspections")}
        head={[t("inspection"), t("lastInspection"), t("nextInspection")]}
        rows={inspections.map((inspection) => [
          tVehicle(`inspections.types.${inspection.type}`),
          inspection.lastPerformedAt ? day(inspection.lastPerformedAt) : "–",
          day(inspection.nextDueAt),
        ])}
      />

      <Table
        title={t("readings")}
        empty={t("noReadings")}
        head={[t("date"), tVehicle("form.mileage")]}
        rows={readings
          .toReversed()
          .map((reading) => [day(reading.recordedAt), distance(reading.odometerKm)])}
      />

      <p className="text-xs text-muted-foreground">{t("footer")}</p>
    </div>
  );
}

function definedOnly<T extends object>(values: T | null): Partial<T> {
  return Object.fromEntries(
    Object.entries(values ?? {}).filter(([, value]) => value != null),
  ) as Partial<T>;
}

function Table({
  title,
  head,
  rows,
  empty,
}: {
  title: string;
  head: string[];
  rows: React.ReactNode[][];
  empty: string;
}) {
  return (
    <section>
      <h2 className="mb-2 break-after-avoid text-base font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">{empty}</p>
      ) : (
        // Focusable, so that the arrow keys scroll it on narrow screens.
        <div
          role="region"
          aria-label={title}
          tabIndex={0}
          className="overflow-x-auto print:overflow-visible"
        >
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-border text-xs text-muted-foreground">
                {head.map((label) => (
                  <th key={label} scope="col" className="py-2 pr-4 font-medium">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((cells, row) => (
                <tr key={row} className="break-inside-avoid border-b border-border align-top">
                  {cells.map((cell, column) => (
                    <td key={column} className="py-2 pr-4 tabular-nums">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
