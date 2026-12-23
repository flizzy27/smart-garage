import { formatCalendarDate } from "@/lib/regional/date";
import { listReceipts } from "@/lib/repositories/documents";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { LogMaintenanceForm } from "@/components/maintenance/LogMaintenanceForm";
import { ScheduleDefaultsPanel } from "@/components/maintenance/ScheduleDefaultsPanel";
import { ScheduleDetailAdjust } from "@/components/maintenance/ScheduleDetailAdjust";
import { MaintenanceHistoryTimeline } from "@/components/maintenance/MaintenanceHistoryTimeline";
import { MaintenanceReceiptUpload } from "@/components/maintenance/MaintenanceReceiptUpload";
import { ScheduleDetailHeader } from "@/components/maintenance/ScheduleDetailHeader";
import { RelatedNotesCard } from "@/components/notes/RelatedNotesCard";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Link } from "@/lib/i18n/navigation";
import { getCurrentUserId } from "@/lib/auth/current-user";
import { suggestedCategoriesForTemplateSlug } from "@/lib/maintenance/item-categories";
import { findPreferencesForUser } from "@/lib/repositories/preferences";
import { getScheduleDetailData } from "@/lib/services/maintenance";
import { listRelatedNotesForSchedule } from "@/lib/services/notes";
import { resolveVehicleAccess } from "@/lib/vehicles/access";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ locale: string; scheduleId: string }>;
  searchParams: Promise<{ view?: string }>;
};

export default async function ScheduleDetailPage({ params, searchParams }: Props) {
  const { locale, scheduleId } = await params;
  const { view } = await searchParams;
  const historyOnly = view === "history";
  setRequestLocale(locale);
  const t = await getTranslations("maintenance.detail");

  const data = await getScheduleDetailData(scheduleId, locale as "en" | "de");
  if (!data) {
    notFound();
  }

  const { schedule, records, itemDefaults, currentOdometerKm } = data;
  const suggestedCategories = suggestedCategoriesForTemplateSlug(schedule.templateSlug);
  const userId = await getCurrentUserId();
  const [relatedNotes, settings, access, receipts] = await Promise.all([
    listRelatedNotesForSchedule(
      schedule.vehicleId,
      schedule.templateId,
      locale as "en" | "de",
    ),
    findPreferencesForUser(userId),
    resolveVehicleAccess(userId, schedule.vehicleId),
    listReceipts(userId, "maintenanceRecordId", schedule.vehicleId),
  ]);
  const canEdit = access?.canEdit ?? false;
  // Notes and receipts are private to the owner.
  const isOwner = access?.role === "OWNER";

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <Link
          href="/maintenance"
          className="text-sm font-medium text-muted-foreground transition hover:text-foreground"
        >
          {"<-"} {t("back")}
        </Link>
      </div>

      <ScheduleDetailHeader
        schedule={schedule}
        recordCount={records.length}
        locale={locale}
        distanceUnit={settings.distanceUnit}
      />

      {historyOnly || !canEdit ? null : (
        <>
          <ScheduleDetailAdjust schedule={schedule} locale={locale as "en" | "de"} />

          <ScheduleDefaultsPanel
            scheduleId={schedule.id}
            defaults={itemDefaults}
            suggestedCategories={suggestedCategories}
          />

          <LogMaintenanceForm
            scheduleId={schedule.id}
            vehicleId={schedule.vehicleId}
            defaultOdometerKm={currentOdometerKm}
            defaultItems={itemDefaults}
            defaultNote={schedule.notes}
            suggestedCategories={suggestedCategories}
            lastServiceOdometerKm={schedule.lastOdometerKm}
            lastServicePerformedAt={schedule.lastPerformedAt}
          />

          {isOwner ? (
            <RelatedNotesCard
              notes={relatedNotes}
              locale={locale as "en" | "de"}
              timeZone={settings.timezone}
              newNoteHref={`/notes/new?vehicleId=${schedule.vehicleId}`}
            />
          ) : null}

          {isOwner ? (
            <MaintenanceReceiptUpload
              vehicleId={schedule.vehicleId}
              records={records.map((record) => ({
                id: record.id,
                label: `${record.serviceName} - ${formatCalendarDate(record.performedAt, locale)}`,
              }))}
            />
          ) : null}
        </>
      )}

      <Card>
        <CardHeader>
          <h2 className="text-sm font-semibold text-foreground">
            {t("historyTitle")}
          </h2>
          <p className="text-xs text-muted-foreground">
            {t("historySubtitle", { count: records.length })}
          </p>
        </CardHeader>
        <CardContent className="pt-0">
          <MaintenanceHistoryTimeline records={records} canEdit={canEdit} compact receipts={receipts} />
        </CardContent>
      </Card>
    </div>
  );
}
