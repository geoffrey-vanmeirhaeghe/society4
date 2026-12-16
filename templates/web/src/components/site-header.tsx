import Link from "next/link";
import { LanguageSwitcher } from "@/components/language-switcher";
import { getT, languageNames, type Locale } from "@/lib/i18n";

/** Header for every page. Kept free of login state so public pages can be pre-rendered. */
export function SiteHeader({ locale }: { locale: Locale }) {
  const t = getT(locale);
  return (
    <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-5 py-4">
      <Link href={`/${locale}`} className="text-lg font-bold tracking-tight">
        Society4
      </Link>
      <div className="flex items-center gap-3">
        <LanguageSwitcher current={locale} names={languageNames} label={t("app.language")} />
      </div>
    </header>
  );
}
