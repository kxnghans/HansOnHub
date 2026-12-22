import { QueryClient } from "@tanstack/react-query";
import type { PortalMode } from "./types";

export const portalKeys = {
  all: ["portal"] as const,
  snapshot: (mode: PortalMode) => [...portalKeys.all, "snapshot", mode] as const,
};

export function createPortalQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 2_000,
        gcTime: 5 * 60_000,
        retry: false,
        refetchOnWindowFocus: true,
        refetchOnReconnect: true,
        refetchIntervalInBackground: false,
      },
      mutations: {
        retry: false,
      },
    },
  });
}
