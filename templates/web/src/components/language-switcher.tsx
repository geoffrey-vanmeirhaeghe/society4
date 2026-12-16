"use client";
// Switches language while staying on the same page, and remembers the choice.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export function LanguageSwitcher({ current, names, label }: { current: string; names: Record<string, string>; label: string }) {
  const pathname = usePathname();
  const rest = pathname.split("/").slice(2).join("/");
  return (
    <nav aria-label={label}>
      <ul className="flex gap-1">
        {Object.entries(names).map(([code, name]) => (
          <li key={code}>
            <Link
              href={`/${code}${rest ? `/${rest}` : ""}`}
              hrefLang={code}
              lang={code}
              aria-current={code === current ? "true" : undefined}
              onClick={() => (document.cookie = `s4_lang=${code};path=/;max-age=31536000;samesite=lax`)}
              className={cn(
                "inline-flex min-h-9 min-w-9 items-center justify-center rounded-md px-2 text-sm font-medium uppercase",
                code === current ? "bg-secondary text-secondary-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span aria-hidden="true">{code}</span>
              <span className="sr-only">{name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
