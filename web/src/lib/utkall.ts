// Utkall: driftsleder kaller ut sjåfører (f.eks. «brøyting nå»), og hver svarer ja eller nei i appen.
import { queryOptions } from "@tanstack/react-query";
import type { Schemas } from "@spjelkdrift/api";
import { api } from "./api";
import { krev } from "./drift";

export type Utkall = Schemas["Callout"];
export type UtkallSvar = Schemas["CalloutAnswer"];

/** Siste uke. Svarene kommer fortløpende, så lista hentes på nytt hvert 15. sekund. */
export const utkallQuery = (fra: string) =>
  queryOptions({
    queryKey: ["utkall", fra],
    queryFn: () => krev(api.GET("/api/utkall", { params: { query: { fra } } })),
    refetchInterval: 15_000,
  });

export const sendUtkall = (body: Schemas["NewCallout"]) => krev(api.POST("/api/utkall", { body }));
export const svarUtkall = (id: string, answer: "ja" | "nei") => krev(api.POST("/api/utkall/{id}/svar", { params: { path: { id } }, body: { answer } }));
