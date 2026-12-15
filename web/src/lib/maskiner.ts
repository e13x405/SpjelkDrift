// Maskiner og kjøretøy: teller, service og EU-kontroll.
import { queryOptions } from "@tanstack/react-query";
import type { Schemas } from "@spjelkdrift/api";
import { api } from "./api";
import { krev } from "./drift";
import { nyId } from "./uuid";

export type Maskin = Schemas["Equipment"];
export type MaskinInn = Schemas["EquipmentInput"];
export type Frist = Schemas["DueStatus"];
export type Teller = Schemas["MeterUnit"];

export const maskinerQuery = queryOptions({
  queryKey: ["maskiner"],
  queryFn: () => krev(api.GET("/api/maskiner")),
});

export const maskinLoggQuery = (id: string) =>
  queryOptions({
    queryKey: ["maskiner", id, "logg"],
    queryFn: () => krev(api.GET("/api/maskiner/{id}/logg", { params: { path: { id } } })),
  });

export const lagreMaskin = (id: string | null, body: MaskinInn) =>
  id ? krev(api.PUT("/api/maskiner/{id}", { params: { path: { id } }, body })) : krev(api.POST("/api/maskiner", { body }));

export const fjernMaskin = (id: string) => krev(api.DELETE("/api/maskiner/{id}", { params: { path: { id } } }));

export const lesAv = (id: string, value: number) =>
  krev(api.POST("/api/maskiner/{id}/avlesning", { params: { path: { id } }, body: { id: nyId(), value } }));

export const forService = (id: string, body: Omit<Schemas["ServiceInput"], "id">) =>
  krev(api.POST("/api/maskiner/{id}/service", { params: { path: { id } }, body: { ...body, id: nyId() } }));

export const enhet = (t: Teller | null | undefined) => (t === "km" ? "km" : t === "timer" ? "t" : "");

const tall = new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 1 });
export const visTeller = (v: number | null | undefined, t: Teller | null | undefined) => (v == null ? "–" : `${tall.format(v)} ${enhet(t)}`.trim());
