// Lønnsarter og normal arbeidsdag: brukes på timene og i CSV-en til lønn.
import { queryOptions } from "@tanstack/react-query";
import type { Schemas } from "@spjelkdrift/api";
import { api } from "./api";
import { krev } from "./drift";

export type Lonnsart = Schemas["WageType"];
export type LonnsartType = Schemas["WageKind"];

export const lonnsartTyper: { id: LonnsartType; navn: string }[] = [
  { id: "normal", navn: "Ordinær tid" },
  { id: "overtid50", navn: "Overtid 50 %" },
  { id: "overtid100", navn: "Overtid 100 %" },
  { id: "tillegg", navn: "Tillegg" },
];

export const lonnsarterQuery = queryOptions({ queryKey: ["lonnsarter"], queryFn: () => krev(api.GET("/api/org/lonnsarter")), staleTime: 5 * 60_000 });
export const arbeidstidQuery = queryOptions({ queryKey: ["arbeidstid"], queryFn: () => krev(api.GET("/api/org/arbeidstid")), staleTime: 5 * 60_000 });

export const lagreLonnsarter = (body: Lonnsart[]) => krev(api.PUT("/api/org/lonnsarter", { body }));
export const lagreArbeidstid = (normal_day_minutes: number) => krev(api.PUT("/api/org/arbeidstid", { body: { normal_day_minutes } }));
