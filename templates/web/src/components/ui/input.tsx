import * as React from "react";
import { cn } from "@/lib/utils";

function Input({ className, ...props }: React.ComponentProps<"input">) {
  return <input data-slot="input" className={cn("min-h-11 w-full rounded-lg border border-input bg-card px-3 text-base", className)} {...props} />;
}
export { Input };
