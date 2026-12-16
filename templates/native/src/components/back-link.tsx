import { router } from "expo-router";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";

export function BackLink({ label, href }: { label: string; href: string }) {
  return (
    <Button variant="link" className="self-start px-0" onPress={() => (router.canGoBack() ? router.back() : router.replace(href))}>
      <Text>‹ {label}</Text>
    </Button>
  );
}
