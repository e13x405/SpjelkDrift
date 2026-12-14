// Timer: føringer fra turene, som driftsleder retter og godkjenner.
import { queryOptions } from "@tanstack/react-query";
import type { Schemas } from "@spjelkdrift/api";
import { api } from "./api";
import { fravaerNavn, type Fravaer } from "./fravaer";
import { krev } from "./drift";

export type Time = Schemas["TimeEntry"];

export const timerQuery = (fra: string, til: string, brukerId?: string) =>
  queryOptions({
    queryKey: ["timer", fra, til, brukerId ?? ""],
    queryFn: () => krev(api.GET("/api/timer", { params: { query: { fra, til, ...(brukerId ? { user_id: brukerId } : {}) } } })),
  });

export const rettTime = (id: string, body: Schemas["TimeInput"]) =>
  krev(api.PUT("/api/timer/{id}", { params: { path: { id } }, body }));

export const forTime = (body: Schemas["NewTimeEntry"]) => krev(api.POST("/api/timer", { body }));
export const godkjennTime = (id: string) => krev(api.POST("/api/timer/{id}/godkjenn", { params: { path: { id } } }));
export const angreGodkjenning = (id: string) => krev(api.DELETE("/api/timer/{id}/godkjenn", { params: { path: { id } } }));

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

/** CSV for lønn/regneark: semikolon, desimalkomma og BOM, som Excel i Norge forventer. */
export function lastNedTimerCsv(timer: Time[], fra: string, til: string, fravaer: Fravaer[] = []) {
  const felt = (v: string | null | undefined) => {
    const s = (v ?? "").replace(/\r?\n/g, " ");
    return /[;"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const linjer = [
    ["Person", "Dato", "Fra", "Til", "Timer", "Sted", "Kunde", "Oppgave", "Status", "Notat"].join(";"),
    ...[...timer]
      .sort((a, b) => a.user_name.localeCompare(b.user_name, "nb") || a.start.localeCompare(b.start))
      .map((t) =>
        [
          felt(t.user_name),
          isoDato(new Date(t.start)),
          klokke(t.start),
          klokke(t.end),
          (t.minutes / 60).toFixed(2).replace(".", ","),
          felt(t.site_name),
          felt(t.customer_name),
          felt(t.task_title),
          t.status === "godkjent" ? "Godkjent" : "Ikke godkjent",
          felt(t.note),
        ].join(";"),
      ),
  ];
  // Fravær i egen del under timene, med hverdager i perioden (avgrenset til måneden av serveren).
  if (fravaer.length)
    linjer.push(
      "",
      ["Person", "Fravær", "Fra og med", "Til og med", "Hverdager", "Timer per dag", "Status", "Notat"].join(";"),
      ...[...fravaer]
        .sort((a, b) => a.user_name.localeCompare(b.user_name, "nb") || a.from.localeCompare(b.from))
        .map((f) =>
          [
            felt(f.user_name),
            fravaerNavn(f.kind),
            f.from,
            f.to,
            String(f.weekdays),
            f.hours_per_day ? String(f.hours_per_day).replace(".", ",") : "",
            f.status === "godkjent" ? "Godkjent" : "Ikke godkjent",
            felt(f.note),
          ].join(";"),
        ),
    );
  const blob = new Blob(["﻿" + linjer.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `timer-${fra}-${til}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
