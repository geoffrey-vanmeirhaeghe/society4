// SPDX-License-Identifier: EUPL-1.2
import { fireEvent, screen } from "@testing-library/react-native";
import { renderScreen, expectAccessibleScreen } from "./helpers";
import Home from "../app/index";
import Login from "../app/login";
import CircleScreen from "../app/circles/[id]/index";
import LogHelp from "../app/circles/[id]/log";
import Check from "../app/check/[entry]";
import { LOCALES } from "@/lib/i18n";

const mockParams: { current: Record<string, string> } = { current: {} };
jest.mock("expo-router", () => ({
  useLocalSearchParams: () => mockParams.current,
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
  Redirect: ({ href }: { href: string }) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Text } = require("react-native");
    return <Text>redirect:{href}</Text>;
  },
  Link: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock("expo-auth-session", () => ({}));
jest.mock("expo-secure-store", () => ({}));
jest.mock("expo-web-browser", () => ({ maybeCompleteAuthSession: jest.fn() }));

const titles = { nl: "Jouw kringen", fr: "Tes cercles", de: "Deine Kreise", en: "Your circles" };

describe.each(LOCALES)("screens in %s", (locale) => {
  it("home is accessible and translated", async () => {
    await renderScreen(<Home />, locale);
    expect(screen.getByRole("heading", { name: titles[locale] })).toBeTruthy();
    expectAccessibleScreen();
  });

  it("circle screen is accessible on every tab", async () => {
    mockParams.current = { id: "opvang-kerkstraat" };
    await renderScreen(<CircleScreen />, locale);
    for (const tab of screen.getAllByRole("tab")) {
      await fireEvent.press(tab);
      expectAccessibleScreen();
    }
  });

  it("log help screen is accessible", async () => {
    mockParams.current = { id: "opvang-kerkstraat" };
    await renderScreen(<LogHelp />, locale);
    expectAccessibleScreen();
    const radios = screen.getAllByRole("radio");
    expect(radios.filter((r) => r.props.accessibilityState?.checked)).toHaveLength(1);
  });

  it("check screen is accessible", async () => {
    mockParams.current = { entry: "e12" };
    await renderScreen(<Check />, locale);
    expectAccessibleScreen();
  });
});

describe("logging in", () => {
  it("sends people without a session to the login screen", async () => {
    await renderScreen(<Home />, "nl", null);
    expect(screen.getByText("redirect:/login")).toBeTruthy();
  });

  it("login screen offers Log in with Society4 in the chosen language", async () => {
    await renderScreen(<Login />, "de", null);
    expect(screen.getByRole("button", { name: "Mit Society4 anmelden" })).toBeTruthy();
    expectAccessibleScreen();
  });

  it("the language switcher changes the language", async () => {
    await renderScreen(<Login />, "nl", null);
    await fireEvent.press(screen.getByRole("radio", { name: "Français" }));
    expect(screen.getByRole("button", { name: "Se connecter avec Society4" })).toBeTruthy();
  });
});

it("shows a TEST VERSION banner while connected to the testnet", async () => {
  await renderScreen(<Login />, "en", null);
  expect(screen.getByText(/TEST VERSION/)).toBeTruthy();
});
