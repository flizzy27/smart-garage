import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/layout/PageHeader";
import { Link } from "@/lib/i18n/navigation";

export default async function NotFound() {
  const t = await getTranslations("notFound");
  return (
    <div className="mx-auto w-full max-w-3xl">
      <PageHeader title={t("title")} subtitle={t("description")} />
      <Link
        href="/"
        className="inline-flex min-h-11 items-center rounded-lg border border-border bg-card px-4 text-sm font-medium text-foreground transition hover:bg-muted"
      >
        {t("home")}
      </Link>
    </div>
  );
}
