import { getTranslations } from "next-intl/server";
import { Link } from "@/lib/i18n/navigation";
import { Card, CardContent } from "@/components/ui/Card";
import { getCurrentUserId } from "@/lib/auth/current-user";
import { formatCalendarDate, todayIsoDate } from "@/lib/regional/date";
import { isWithinReminderPeriod, toDeadlines, type Deadline } from "@/lib/reminders/deadlines";
import { listDeadlineRows } from "@/lib/repositories/reminder-deliveries";
import { findPreferencesForUser } from "@/lib/repositories/preferences";
import { vehicleAccessWhere } from "@/lib/vehicles/access";

type Props = {
  locale: string;
};

function dateLabel({ kind, autoRenew, daysLeft }: Deadline) {
  if (kind !== "INSURANCE") return daysLeft < 0 ? "inspectionOverdue" : "inspectionDue";
  if (autoRenew) return "insuranceRenews";
  return daysLeft < 0 ? "insuranceEnded" : "insuranceEnds";
}

export async function DeadlineReminders({ locale }: Props) {
  const t = await getTranslations("reminders");
  const userId = await getCurrentUserId();
  const [{ inspections, policies }, { timezone }] = await Promise.all([
    listDeadlineRows(userId, vehicleAccessWhere(userId)),
    findPreferencesForUser(userId),
  ]);
  const items = toDeadlines(inspections, policies, todayIsoDate(timezone)).filter(
    isWithinReminderPeriod,
  );

  if (items.length === 0) return null;

  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold text-foreground">{t("deadlinesTitle")}</h2>
      <ul className="space-y-2">
        {items.map((item) => {
          const vehicleName =
            [item.vehicle.make, item.vehicle.model].filter(Boolean).join(" ") ||
            item.vehicle.licensePlate ||
            item.vehicle.id;
          return (
            <li key={item.id}>
              <Link href={`/vehicles/${item.vehicle.id}`}>
                <Card
                  className={`transition hover:border-accent/40 ${
                    item.daysLeft < 0
                      ? "border-danger/40 bg-danger-muted/30"
                      : "border-warning/40 bg-warning-muted/20"
                  }`}
                >
                  <CardContent className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="break-words font-medium text-foreground">
                        {item.kind === "INSURANCE"
                          ? t("insurance", { provider: item.provider ?? "" })
                          : item.kind === "HU"
                            ? "HU / TÜV"
                            : "AU"}
                      </p>
                      <p className="text-xs text-muted-foreground">{vehicleName}</p>
                      {item.autoRenew ? (
                        <p className="text-xs text-muted-foreground">{t("checkNotice")}</p>
                      ) : null}
                    </div>
                    <span className="text-right text-xs tabular-nums text-muted-foreground">
                      {t(dateLabel(item), { date: formatCalendarDate(item.dueAt, locale) })}
                    </span>
                  </CardContent>
                </Card>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
