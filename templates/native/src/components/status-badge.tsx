import { Badge } from "@/components/ui/badge";
import type { T } from "@/lib/i18n";
import type { Status } from "@/lib/mock";

const variant = { waiting: "warning", confirmed: "secondary", onhold: "info" } as const;

export function StatusBadge({ status, t }: { status: Status; t: T }) {
  return <Badge variant={variant[status]} label={t(`status.${status}`)} />;
}
