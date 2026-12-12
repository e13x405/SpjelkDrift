// Timer: føringer fra turene, som driftsleder retter og godkjenner.
import { queryOptions } from "@tanstack/react-query";
import type { Schemas } from "@spjelkdrift/api";
import { api } from "./api";
import { krev } from "./drift";

export type Time = Schemas["TimeEntry"];

export const timerQuery = (fra: string, til: string, brukerId?: string) =>
  queryOptions({
    queryKey: ["timer", fra, til, brukerId ?? ""],
    queryFn: () => krev(api.GET("/api/timer", { params: { query: { fra, til, ...(brukerId ? { user_id: brukerId } : {}) } } })),
  });

export const rettTime = (id: string, body: Schemas["TimeInput"]) =>
  krev(api.PUT("/api/timer/{id}", { params: { path: { id } }, body }));

export const godkjennTime = (id: string) => krev(api.POST("/api/timer/{id}/godkjenn", { params: { path: { id } } }));

/** Lokal dato som YYYY-MM-DD. */
export const isoDato = (d: Date) => d.toLocaleDateString("sv-SE");

/** Mandag i uka som inneholder d. */
export function mandag(d: Date): Date {
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7));
  return m;
}

export function plussDager(d: Date, n: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

/** ISO-ukenummer. */
export function ukenummer(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dag = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dag);
  const aar = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - aar.getTime()) / 86400000 + 1) / 7);
}

export const klokke = (iso: string) => new Date(iso).toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" });

export function varighet(min: number): string {
  const t = Math.floor(min / 60);
  const m = min % 60;
  return t ? (m ? `${t} t ${m} min` : `${t} t`) : `${m} min`;
}

/** Dato og klokkeslett (lokal tid) til ISO. Slutt før start betyr over midnatt. */
export function tilIso(dato: string, fra: string, til: string): { start: string; end: string } {
  const start = new Date(`${dato}T${fra}`);
  const slutt = new Date(`${dato}T${til}`);
  if (slutt <= start) slutt.setDate(slutt.getDate() + 1);
  return { start: start.toISOString(), end: slutt.toISOString() };
}
