// Utkall: driftsleder kaller ut sjåførene på rutene som skal kjøres, og hver svarer i appen.
import { useMutation, useQueryClient, queryOptions } from "@tanstack/react-query";
import type { Schemas } from "@spjelkdrift/api";
import { api } from "./api";
import { krev } from "./drift";

export type Utkall = Schemas["Callout"];

/** Svarene kommer fortløpende, så lista hentes på nytt hvert 10. sekund. */
export const utkallQuery = (fra: string) =>
  queryOptions({
    queryKey: ["utkall", fra],
    queryFn: () => krev(api.GET("/api/utkall", { params: { query: { fra } } })),
    refetchInterval: 10_000,
  });

export const sendUtkall = (body: Schemas["NewCallout"]) => krev(api.POST("/api/utkall", { body }));

/** Da vet lederen at utkallet er sett, selv om svaret ikke er gitt ennå. */
export const meldSett = (id: string) => krev(api.POST("/api/utkall/{id}/sett", { params: { path: { id } } }));

/** Det man kan gjøre med et utkall som er sendt. Listene hentes på nytt etterpå. */
export function useUtkall(id: string) {
  const qc = useQueryClient();
  const onSuccess = () => Promise.all([qc.invalidateQueries({ queryKey: ["utkall"] }), qc.invalidateQueries({ queryKey: ["ruter"] })]);
  const path = { id };
  return {
    svar: useMutation({
      meta: { melding: "Svaret er sendt" },
      mutationFn: (body: Schemas["AnswerInput"]) => krev(api.POST("/api/utkall/{id}/svar", { params: { path }, body })),
      onSuccess,
    }),
    giTil: useMutation({
      meta: { melding: "Sjåføren er spurt" },
      mutationFn: (v: { rute: string; sjafor: string }) =>
        krev(api.PUT("/api/utkall/{id}/rute/{route_id}", { params: { path: { id, route_id: v.rute } }, body: { user_id: v.sjafor } })),
      onSuccess,
    }),
    avlys: useMutation({
      meta: { melding: "Utkallet er avlyst" },
      mutationFn: () => krev(api.POST("/api/utkall/{id}/avlys", { params: { path } })),
      onSuccess,
    }),
  };
}
