import { redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { PageHeader } from "@/components/layout/PageHeader";
import { ChangePasswordForm, OtherDevices } from "@/components/settings/AccountSettings";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { getCurrentUser } from "@/lib/auth/current-user";
import { getAccountSecurity } from "@/lib/services/auth";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ locale: string }> };

export default async function AccountSettingsPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (!(await getCurrentUser())) redirect(`/${locale}/login?sessionExpired=1`);

  const t = await getTranslations("pages.settings.account");
  const { otherSessions, hasSso } = await getAccountSecurity();

  return (
    <div className="space-y-6">
      <PageHeader title={t("title")} subtitle={t("description")} />
      <SettingsSection title={t("password.title")} description={t("password.description")}>
        <ChangePasswordForm hasSso={hasSso} />
      </SettingsSection>
      <SettingsSection title={t("devices.title")} description={t("devices.description")}>
        <OtherDevices count={otherSessions} />
      </SettingsSection>
    </div>
  );
}
