// Shown on every page while the app is connected to the Chiado testnet, so a test setup can never
// quietly pass for the real thing. Set SOCIETY4_NETWORK=gnosis only after the move to mainnet.
export function TestBanner({ label }: { label: string }) {
  if ((process.env.SOCIETY4_NETWORK ?? "chiado") === "gnosis") return null;
  return (
    <div role="note" className="bg-foreground px-5 py-2 text-center text-sm font-semibold text-background">
      {label}
    </div>
  );
}
