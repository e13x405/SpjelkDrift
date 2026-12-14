// Fravær: ferie, sykdom, egenmelding, avspasering og permisjon. Godkjennes som timer.
import { queryOptions } from "@tanstack/react-query";
import type { Schemas } from "@spjelkdrift/api";
import { api } from "./api";
import { krev } from "./drift";

export type Fravaer = Schemas["Absence"];
export type FravaerType = Schemas["AbsenceKind"];

export const fravaerTyper: { verdi: FravaerType; navn: string }[] = [
  { verdi: "ferie", navn: "Ferie" },
  { verdi: "sykdom", navn: "Sykmelding" },
  { verdi: "egenmelding", navn: "Egenmelding" },
  { verdi: "avspasering", navn: "Avspasering" },
  { verdi: "permisjon", navn: "Permisjon" },
];
export const fravaerNavn = (k: FravaerType) => fravaerTyper.find((t) => t.verdi === k)?.navn ?? k;

export const fravaerQuery = (fra: string, til: string, brukerId?: string) =>
  queryOptions({
    queryKey: ["fravaer", fra, til, brukerId ?? ""],
    queryFn: () => krev(api.GET("/api/fravaer", { params: { query: { fra, til, user_id: brukerId } } })),
  });

export const nyttFravaer = (body: Schemas["AbsenceInput"]) => krev(api.POST("/api/fravaer", { body }));
export const endreFravaer = (id: string, body: Schemas["AbsenceInput"]) => krev(api.PUT("/api/fravaer/{id}", { params: { path: { id } }, body }));
export const slettFravaer = (id: string) => krev(api.DELETE("/api/fravaer/{id}", { params: { path: { id } } }));
export const godkjennFravaer = (id: string) => krev(api.POST("/api/fravaer/{id}/godkjenn", { params: { path: { id } } }));
export const angreFravaer = (id: string) => krev(api.DELETE("/api/fravaer/{id}/godkjenn", { params: { path: { id } } }));
