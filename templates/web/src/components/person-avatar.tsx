import * as React from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";

/** Someone's initial. Hidden from screen readers, because the name is always next to it in text. */
export function PersonAvatar({ name, ...props }: { name: string } & React.ComponentProps<typeof Avatar>) {
  return (
    <Avatar aria-hidden="true" {...props}>
      <AvatarFallback>{name[0]}</AvatarFallback>
    </Avatar>
  );
}
