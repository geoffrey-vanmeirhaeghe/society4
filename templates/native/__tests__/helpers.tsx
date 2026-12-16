import type { ReactElement } from "react";
import { render, screen } from "@testing-library/react-native";
import { StaticAuthProvider, type Session } from "@/lib/auth";
import { I18nProvider, type Locale } from "@/lib/i18n";

export const ann: Session = { sub: "dev-ann", name: "Ann Peeters", locale: "nl", accessToken: "test", expiresAt: Date.now() + 3_600_000 };

export async function renderScreen(ui: ReactElement, locale: Locale, session: Session | null = ann) {
  return await render(
    <I18nProvider initial={locale}>
      <StaticAuthProvider session={session}>{ui}</StaticAuthProvider>
    </I18nProvider>,
  );
}

const INTERACTIVE = new Set(["button", "link", "radio", "tab", "checkbox", "switch"]);

type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

/** Text a screen reader would read for an element: its label, or the text inside it. */
function spokenName(node: { props: Record<string, unknown>; children: unknown[] }): string {
  const label = node.props.accessibilityLabel ?? node.props["aria-label"];
  if (typeof label === "string") return label;
  const parts: string[] = [];
  const walk = (n: unknown) => {
    if (typeof n === "string" || typeof n === "number") parts.push(String(n));
    else if (n && typeof n === "object" && "children" in n) (n as { children: unknown[] }).children.forEach(walk);
  };
  node.children.forEach(walk);
  return parts.join("").trim();
}

/**
 * Checks what automated tools can check on a native screen:
 * - every control (button, link, radio, tab) has a role and a name a screen reader can say
 * - the screen has at least one heading
 * - text fields have a label
 * - no untranslated text keys leak onto the screen
 */
export function expectAccessibleScreen() {
  const all: Node[] = [];
  const collect = (n: unknown) => {
    if (n && typeof n === "object" && "props" in n) {
      all.push(n as Node);
      ((n as Node).children ?? []).forEach(collect);
    }
  };
  collect((screen as unknown as { container?: unknown }).container ?? screen.root);
  const controls = all.filter((n) => INTERACTIVE.has((n.props.accessibilityRole ?? n.props.role) as string));
  const pressables = all.filter((n) => typeof n.props.onClick === "function" || typeof n.props.onPress === "function");
  for (const p of pressables) {
    expect(INTERACTIVE.has((p.props.accessibilityRole ?? p.props.role) as string)).toBe(true);
  }
  for (const c of controls) expect(spokenName(c)).not.toBe("");
  expect(screen.getAllByRole("heading").length).toBeGreaterThan(0);
  for (const input of all.filter((n) => n.type === "TextInput")) {
    expect(typeof input.props.accessibilityLabel === "string" && input.props.accessibilityLabel.length > 0).toBe(true);
  }
  const text = all.filter((n) => n.type === "Text").map((n) => spokenName(n)).join(" ");
  expect(text).not.toMatch(/\b(app|circle|log|check|status|kind|auth)\.[a-zA-Z.]+\b/);
}
