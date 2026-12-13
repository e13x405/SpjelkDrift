import "@fontsource-variable/inter";
import "./index.css";

import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { visMelding } from "./lib/melding";
import { createAppRouter } from "./router";

// Data regnes som fersk en stund, så sidebytter viser det vi har med en gang i stedet for å laste på nytt.
const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 1 } },
  mutationCache: new MutationCache({
    onSuccess: (_data, variabler, _ctx, mutation) => {
      const m = mutation.meta?.melding;
      const tekst = typeof m === "function" ? m(variabler) : m;
      if (tekst) visMelding(tekst);
    },
  }),
});
const router = createAppRouter(queryClient);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
