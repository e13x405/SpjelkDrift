// Punkter og portkode på et sted, til sjåføren.
import { queryOptions } from "@tanstack/react-query";
import type { IkonNavn } from "../ikoner";
import { api } from "./api";
import { krev } from "./drift";
import type { Body, Sted, Svar } from "./typer";

export type StedPunkt = Sted["points"][number];
export type PunktType = StedPunkt["kind"];
export type PunktInn = Body<"/api/steder/{id}/punkter", "post">;

/** I samme rekkefølge som i appen. */
export const punktTyper: { verdi: PunktType; navn: string; ikon: IkonNavn; hjelp: string }[] = [
  { verdi: "kum", navn: "Kum", ikon: "kum", hjelp: "Klikk der kumlokket er." },
  { verdi: "fartshump", navn: "Fartshump", ikon: "fartshump", hjelp: "Klikk midt på fartshumpen." },
  { verdi: "kant", navn: "Kant", ikon: "kant", hjelp: "Klikk der kanten er lett å treffe med skjæret." },
  { verdi: "hinder", navn: "Annet hinder", ikon: "avvik", hjelp: "Klikk der det er noe å passe på, og skriv hva det er." },
  { verdi: "snoplass", navn: "Snøen hit", ikon: "sno", hjelp: "Klikk der snøen skal ligge." },
];

export const punktType = (k: PunktType) => punktTyper.find((t) => t.verdi === k)!;

export const lagrePunkt = (stedId: string, id: string | null, body: PunktInn) =>
  id
    ? krev(api.PUT("/api/steder/{id}/punkter/{point_id}", { params: { path: { id: stedId, point_id: id } }, body }))
    : krev(api.POST("/api/steder/{id}/punkter", { params: { path: { id: stedId } }, body }));

export const slettPunkt = (stedId: string, id: string) =>
  krev(api.DELETE("/api/steder/{id}/punkter/{point_id}", { params: { path: { id: stedId, point_id: id } } }));

export type PunktForslag = Svar<"/api/steder/{id}/punktforslag", "get">["points"][number];

/** Fartshumper og kummer ved stedet fra Vegvesenets åpne data. Hentes bare når lederen ber om det. */
export const punktforslagQuery = (stedId: string) =>
  queryOptions({
    queryKey: ["punktforslag", stedId],
    queryFn: () => krev(api.GET("/api/steder/{id}/punktforslag", { params: { path: { id: stedId } } })),
    enabled: false,
    retry: false,
    staleTime: Infinity,
  });

/** Bare for dem som kjører eller leder. Hentes for seg, så koden aldri ligger sammen med stedene. */
export const portkoderQuery = queryOptions({
  queryKey: ["portkoder"],
  queryFn: () => krev(api.GET("/api/steder/portkoder")),
});

export const lagrePortkode = (stedId: string, code: string) =>
  krev(api.PUT("/api/steder/{id}/portkode", { params: { path: { id: stedId } }, body: { code } }));
