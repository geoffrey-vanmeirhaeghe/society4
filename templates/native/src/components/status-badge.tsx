import { Badge } from "@/components/ui/badge";
import { Text } from "@/components/ui/text";
import type { T } from "@/lib/i18n";
import type { Status } from "@/lib/mock";

const variant = { waiting: "outline", confirmed: "secondary", onhold: "default" } as const;

export function StatusBadge({ status, t }: { status: Status; t: T }) {
  return (
    <Badge variant={variant[status]}>
      <Text>{t(`status.${status}`)}</Text>
    </Badge>
  );
}
