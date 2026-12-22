import { View } from "react-native";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Text } from "@/components/ui/text";

/** Someone's initial. Hidden from screen readers, because the name is always next to it in text. */
export function PersonAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden aria-hidden>
      <Avatar alt={name} className={className}>
        <AvatarFallback>
          <Text className="text-sm text-muted-foreground">{name[0]}</Text>
        </AvatarFallback>
      </Avatar>
    </View>
  );
}
