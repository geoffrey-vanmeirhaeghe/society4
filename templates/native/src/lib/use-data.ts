import { useAuth } from "@/lib/auth";
import { mockData } from "@/lib/mock";

/** The logged-in person and their (mock) data. Replace mockData with calls to your app server. */
export function useData() {
  const { session } = useAuth();
  const me = { id: session!.sub, name: session!.name?.split(" ")[0] ?? session!.sub };
  return { me, ...mockData(me) };
}
