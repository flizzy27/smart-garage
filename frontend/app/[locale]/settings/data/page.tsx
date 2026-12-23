import { getTranslations, setRequestLocale } from "next-intl/server";
import { PageHeader } from "@/components/layout/PageHeader";
import { DatabaseBackupSettings } from "@/components/settings/DatabaseBackupSettings";
import { ExportSettings } from "@/components/settings/ExportSettings";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { getCurrentUser, getCurrentUserId } from "@/lib/auth/current-user";
import { getBackupStatus } from "@/lib/services/database-backup";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ locale: string }> };

export default async function DataSettingsPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  await getCurrentUserId();
  const t = await getTranslations("pages.settings.export");
  const tBackup = await getTranslations("pages.settings.databaseBackup");
  const user = await getCurrentUser();
  const backupStatus = user?.role === "ADMIN" ? await getBackupStatus() : null;

  return (
    <div className="space-y-6">
      <PageHeader title={t("title")} subtitle={t("description")} />
      <SettingsSection title={t("sectionTitle")} description={t("sectionDescription")}>
        <ExportSettings />
      </SettingsSection>
      {backupStatus ? (
        <SettingsSection title={tBackup("title")} description={tBackup("description")}>
          <DatabaseBackupSettings status={backupStatus} />
        </SettingsSection>
      ) : null}
    </div>
  );
}
