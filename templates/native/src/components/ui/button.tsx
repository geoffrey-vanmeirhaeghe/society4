import { cva, type VariantProps } from "class-variance-authority";
import { Pressable, type PressableProps } from "react-native";
import { TextClassContext } from "./text";
import { cn } from "@/lib/utils";

// Minimum 44pt touch targets (Apple HIG; Android asks 48dp, reached through hitSlop).
const buttonVariants = cva("flex-row items-center justify-center gap-2 rounded-lg active:opacity-80", {
  variants: {
    variant: {
      default: "bg-primary",
      outline: "border border-input bg-card",
      secondary: "bg-secondary",
      ghost: "",
      link: "",
    },
    size: {
      default: "min-h-11 px-4 py-2",
      lg: "min-h-12 rounded-xl px-6",
      sm: "min-h-9 px-3",
    },
  },
  defaultVariants: { variant: "default", size: "default" },
});

const textVariants = cva("font-semibold", {
  variants: {
    variant: {
      default: "text-primary-foreground",
      outline: "text-foreground",
      secondary: "text-secondary-foreground",
      ghost: "text-foreground",
      link: "text-primary underline",
    },
    size: { default: "text-sm", lg: "text-base", sm: "text-sm" },
  },
  defaultVariants: { variant: "default", size: "default" },
});

type ButtonProps = PressableProps & VariantProps<typeof buttonVariants> & { className?: string };

export function Button({ className, variant, size, ...props }: ButtonProps) {
  return (
    <TextClassContext.Provider value={textVariants({ variant, size })}>
      <Pressable
        role="button"
        accessibilityRole="button"
        hitSlop={4}
        className={cn(buttonVariants({ variant, size }), props.disabled && "opacity-50", className)}
        {...props}
      />
    </TextClassContext.Provider>
  );
}
