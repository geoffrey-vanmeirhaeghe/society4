import * as React from "react";
import { cn } from "@/lib/utils";

/** Initial in a circle. The name is read out by screen readers unless decorative. */
function Avatar({ name, decorative = false, className }: { name: string; decorative?: boolean; className?: string }) {
  return (
    <span
      data-slot="avatar"
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : name}
      aria-hidden={decorative || undefined}
      className={cn("inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground font-semibold", className)}
    >
      {name[0]}
    </span>
  );
}
export { Avatar };
