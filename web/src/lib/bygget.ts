// Bygget: etasjer, utstyrstyper og enheter på et sted, og historikken til hver enhet.
import { queryOptions } from "@tanstack/react-query";
import type { Schemas } from "@spjelkdrift/api";
import { api } from "./api";
import { krev } from "./drift";
import { nyId } from "./uuid";

export type Bygget = Schemas["Bygget"];
export type Utstyrstype = Schemas["EquipmentType"];
export type Enhet = Schemas["Unit"];
export type Enhetshendelse = Schemas["ObjectEvent"];
export type EnhetshendelseType = Schemas["ObjectEventKind"];

export const byggetQuery = (stedId: string) =>
  queryOptions({
    queryKey: ["bygget", stedId],
    queryFn: () => krev(api.GET("/api/steder/{id}/bygget", { params: { path: { id: stedId } } })),
  });

export const lagreBygget = (stedId: string, body: Schemas["ByggetInput"]) =>
  krev(api.PUT("/api/steder/{id}/bygget", { params: { path: { id: stedId } }, body }));

export const endreIntervall = (typeId: string, interval_months: number) =>
  krev(api.PUT("/api/utstyrstyper/{id}", { params: { path: { id: typeId } }, body: { interval_months } }));

export const hendelserQuery = (enhetId: string) =>
  queryOptions({
    queryKey: ["enhet-hendelser", enhetId],
    queryFn: () => krev(api.GET("/api/objekter/{id}/hendelser", { params: { path: { id: enhetId } } })),
  });

export const meldEndring = (enhetId: string, kind: EnhetshendelseType, note?: string) =>
  krev(api.POST("/api/objekter/{id}/hendelser", { params: { path: { id: enhetId } }, body: { id: nyId(), kind, note: note ?? null } }));

export const HENDELSE: Record<EnhetshendelseType, string> = {
  lagt_til: "Lagt til",
  flyttet: "Flyttet",
  byttet: "Byttet",
  fjernet: "Fjernet",
  finnes_ikke: "Finnes ikke",
  gjenopprettet: "Tatt i bruk igjen",
};

/** «Hvert kvartal», «Hver 6. måned» … */
export function visIntervall(m: number): string {
  if (m === 1) return "Hver måned";
  if (m === 3) return "Hvert kvartal";
  if (m === 12) return "Hvert år";
  return `Hver ${m}. måned`;
}

export const INTERVALLER = [1, 3, 6, 12, 24, 60];
