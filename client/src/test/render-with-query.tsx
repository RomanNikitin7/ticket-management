import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";

// retry: false matches the app's QueryClient in main.tsx.
export const createTestQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });

/**
 * Renders inside a QueryClientProvider. Each call gets a new client, so tests
 * share no cache. Pass the same client to two calls to test caching.
 */
export function renderWithQuery(ui: ReactElement, client = createTestQueryClient()) {
  // As a wrapper, the provider also stays in place on rerender().
  return render(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}
