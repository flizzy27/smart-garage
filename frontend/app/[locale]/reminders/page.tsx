import { getTranslations, setRequestLocale } from "next-intl/server";
import { PageHeader } from "@/components/layout/PageHeader";
import { RemindersPanel } from "@/components/reminders/RemindersPanel";
import { DeadlineReminders } from "@/components/reminders/DeadlineReminders";
import { getCurrentUserId } from "@/lib/auth/current-user";
import { listVehicleOptions } from "@/lib/repositories/vehicles";
import { getMaintenancePageData } from "@/lib/services/maintenance";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ locale: string }> };

export default async function RemindersPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("reminders");

  const [{ schedules }, vehicles] = await Promise.all([
    getMaintenancePageData(locale as "en" | "de"),
    getCurrentUserId().then(listVehicleOptions),
  ]);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <PageHeader title={t("title")} subtitle={t("subtitle")} />
      <DeadlineReminders locale={locale} />
      <RemindersPanel
        schedules={schedules}
        editableVehicleIds={vehicles.filter((v) => v.canEdit).map((v) => v.id)}
      />
    </div>
  );
}
