// Punkter og adkomst (kode, kort, nummer) på et sted, til sjåføren.
import { queryOptions } from "@tanstack/react-query";
import { api } from "./api";
import { krev } from "./drift";
import type { Body, Sted } from "./typer";

export type StedPunkt = Sted["points"][number];
export type PunktType = StedPunkt["kind"];
export type PunktInn = Body<"/api/steder/{id}/punkter", "post">;

/** I samme rekkefølge som i appen. */
export const punktTyper: { verdi: PunktType; navn: string; hjelp: string }[] = [
  { verdi: "kum", navn: "Kum", hjelp: "Klikk der kumlokket er." },
  { verdi: "fartshump", navn: "Fartshump", hjelp: "Klikk midt på fartshumpen." },
  { verdi: "kant", navn: "Kant", hjelp: "Klikk der kanten er lett å treffe med skjæret." },
  { verdi: "hinder", navn: "Annet hinder", hjelp: "Klikk der det er noe å passe på, og skriv hva det er." },
  { verdi: "snoplass", navn: "Snøen hit", hjelp: "Klikk der snøen skal ligge." },
];

export const punktType = (k: PunktType) => punktTyper.find((t) => t.verdi === k)!;

export const lagrePunkt = (stedId: string, id: string | null, body: PunktInn) =>
  id
    ? krev(api.PUT("/api/steder/{id}/punkter/{point_id}", { params: { path: { id: stedId, point_id: id } }, body }))
    : krev(api.POST("/api/steder/{id}/punkter", { params: { path: { id: stedId } }, body }));

export const slettPunkt = (stedId: string, id: string) =>
  krev(api.DELETE("/api/steder/{id}/punkter/{point_id}", { params: { path: { id: stedId, point_id: id } } }));

/** Teksten på merket. «Annet hinder» sier ingenting når vi vet hva det er. */
export const punktTekst = (p: Pick<StedPunkt, "kind" | "note">) => {
  const navn = punktType(p.kind).navn;
  return !p.note ? navn : p.kind === "hinder" ? p.note : `${navn}: ${p.note}`;
};

export const visSkjulte = (stedId: string) => krev(api.POST("/api/steder/{id}/punkter/vis-skjulte", { params: { path: { id: stedId } } }));

/** Bare for dem som kjører eller leder. Hentes for seg, så adkomsten aldri ligger sammen med stedene. */
export const portkoderQuery = queryOptions({
  queryKey: ["portkoder"],
  queryFn: () => krev(api.GET("/api/steder/portkoder")),
});

export type AdkomstInn = Body<"/api/steder/{id}/portkode", "put">;

export const lagreAdkomst = (stedId: string, body: AdkomstInn) => krev(api.PUT("/api/steder/{id}/portkode", { params: { path: { id: stedId } }, body }));
