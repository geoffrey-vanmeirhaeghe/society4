import { cva, type VariantProps } from "class-variance-authority";
import { View } from "react-native";
import { Text } from "./text";
import { cn } from "@/lib/utils";

const badgeVariants = cva("self-start rounded-full border px-2.5 py-0.5", {
  variants: {
    variant: {
      warning: "border-warning bg-card",
      info: "border-info bg-card",
      secondary: "border-transparent bg-secondary",
    },
  },
  defaultVariants: { variant: "secondary" },
});
const textVariants = cva("text-xs font-semibold", {
  variants: { variant: { warning: "text-warning", info: "text-info", secondary: "text-secondary-foreground" } },
  defaultVariants: { variant: "secondary" },
});

export function Badge({ label, variant }: { label: string } & VariantProps<typeof badgeVariants>) {
  return (
    <View className={cn(badgeVariants({ variant }))}>
      <Text className={textVariants({ variant })}>{label}</Text>
    </View>
  );
}
