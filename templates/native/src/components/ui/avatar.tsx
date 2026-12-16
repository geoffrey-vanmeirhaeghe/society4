import { View } from "react-native";
import { Text } from "./text";
import { cn } from "@/lib/utils";

/** Initial in a circle. Hidden from screen readers when the name is already said next to it. */
export function Avatar({ name, className, decorative = true }: { name: string; className?: string; decorative?: boolean }) {
  return (
    <View
      accessible={!decorative}
      accessibilityLabel={decorative ? undefined : name}
      importantForAccessibility={decorative ? "no-hide-descendants" : "auto"}
      accessibilityElementsHidden={decorative}
      className={cn("size-10 items-center justify-center rounded-full bg-secondary", className)}
    >
      <Text className="font-semibold text-secondary-foreground">{name[0]}</Text>
    </View>
  );
}
