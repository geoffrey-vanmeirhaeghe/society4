import * as TabsPrimitive from "@rn-primitives/tabs";
import { TextClassContext } from "./text";
import { cn } from "@/lib/utils";

export const Tabs = TabsPrimitive.Root;

export function TabsList({ className, ...props }: TabsPrimitive.ListProps) {
  return <TabsPrimitive.List className={cn("flex-row rounded-xl bg-muted p-1", className)} {...props} />;
}

export function TabsTrigger({ className, ...props }: TabsPrimitive.TriggerProps) {
  const { value } = TabsPrimitive.useRootContext();
  const active = value === props.value;
  return (
    <TextClassContext.Provider value={cn("text-sm font-medium", active ? "text-foreground" : "text-muted-foreground")}>
      <TabsPrimitive.Trigger
        className={cn("min-h-10 flex-1 items-center justify-center rounded-lg px-3", active && "bg-card shadow-sm", className)}
        {...props}
      />
    </TextClassContext.Provider>
  );
}

export function TabsContent({ className, ...props }: TabsPrimitive.ContentProps) {
  return <TabsPrimitive.Content className={cn("gap-3 pt-3", className)} {...props} />;
}
