import * as Slot from "@rn-primitives/slot";
import { createContext, useContext } from "react";
import { Text as RNText, type TextProps } from "react-native";
import { cn } from "@/lib/utils";

/** Lets a parent (like a Button) set the text style of the Text inside it. */
export const TextClassContext = createContext<string | undefined>(undefined);

export function Text({ className, asChild, ...props }: TextProps & { className?: string; asChild?: boolean }) {
  const inherited = useContext(TextClassContext);
  const Comp = asChild ? Slot.Text : RNText;
  return <Comp className={cn("text-base text-foreground", inherited, className)} {...props} />;
}

/** A heading that screen readers announce as one (VoiceOver rotor, TalkBack headings). */
export function Heading({ className, ...props }: TextProps & { className?: string }) {
  return <Text role="heading" accessibilityRole="header" className={cn("text-2xl font-bold tracking-tight", className)} {...props} />;
}

export function Muted({ className, ...props }: TextProps & { className?: string }) {
  return <Text className={cn("text-sm text-muted-foreground", className)} {...props} />;
}
