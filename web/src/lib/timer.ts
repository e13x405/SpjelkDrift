// Timer: føringer fra turene, som driftsleder retter og godkjenner.
import { queryOptions } from "@tanstack/react-query";
import type { Schemas } from "@spjelkdrift/api";
import { api } from "./api";
import { fravaerNavn, type Fravaer } from "./fravaer";
import type { Lonnsart } from "./lonn";
import { krev } from "./drift";
import { lagreFil } from "./nedlasting";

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

/** Sesongen starter 1. oktober. */
export function sesongStart(): string {
  const d = new Date();
  return `${d.getMonth() >= 9 ? d.getFullYear() : d.getFullYear() - 1}-10-01`;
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

/** «04:32», slik tidsfeltene og regnearket vil ha det. Til å lese brukes `klokke` i tekst.ts. */
export const klokkeFelt = (iso: string) => new Date(iso).toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" });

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
export function lastNedTimerCsv(timer: Time[], fra: string, til: string, fravaer: Fravaer[] = [], arter: Lonnsart[] = [], normalDag = 450) {
  const art = (kode: string | null | undefined) => (kode ? arter.find((a) => a.code === kode) : undefined);
  const t2 = (min: number) => (min / 60).toFixed(2).replace(".", ",");
  const felt = (v: string | null | undefined) => {
    const s = (v ?? "").replace(/\r?\n/g, " ");
    return /[;"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const linjer = [
    ["Person", "Dato", "Fra", "Til", "Timer", "Lønnsart", "Lønnsartnavn", "Sted", "Kunde", "Oppgave", "Status", "Notat"].join(";"),
    ...[...timer]
      .sort((a, b) => a.user_name.localeCompare(b.user_name, "nb") || a.start.localeCompare(b.start))
      .map((t) =>
        [
          felt(t.user_name),
          isoDato(new Date(t.start)),
          klokkeFelt(t.start),
          klokkeFelt(t.end),
          t2(t.minutes),
          felt(t.wage_type_code),
          felt(t.wage_type_code ? (art(t.wage_type_code)?.name ?? "") : "Ordinær tid"),
          felt(t.site_name),
          felt(t.customer_name),
          felt(t.task_title),
          t.status === "godkjent" ? "Godkjent" : "Ikke godkjent",
          felt(t.note),
        ].join(";"),
      ),
  ];
  // Sum per person: ordinær tid opp til normal arbeidsdag, overtid utover den (per dag) og hver lønnsart for seg.
  const per = new Map<string, { navn: string; dager: Map<string, number>; arter: Map<string, number> }>();
  for (const t of timer) {
    const p = per.get(t.user_id) ?? { navn: t.user_name, dager: new Map(), arter: new Map() };
    const a = art(t.wage_type_code);
    if (!t.wage_type_code || a?.kind === "normal") {
      const d = isoDato(new Date(t.start));
      p.dager.set(d, (p.dager.get(d) ?? 0) + t.minutes);
    }
    if (t.wage_type_code) p.arter.set(t.wage_type_code, (p.arter.get(t.wage_type_code) ?? 0) + t.minutes);
    per.set(t.user_id, p);
  }
  if (per.size) {
    const koder = arter.filter((a) => [...per.values()].some((p) => p.arter.has(a.code))).map((a) => a.code);
    for (const p of per.values()) for (const k of p.arter.keys()) if (!koder.includes(k)) koder.push(k);
    linjer.push(
      "",
      ["Person", "Ordinær tid", `Overtid (over ${t2(normalDag)} t per dag)`, ...koder.map((k) => `${art(k)?.name ?? k} (${k})`)].join(";"),
      ...[...per.values()]
        .sort((a, b) => a.navn.localeCompare(b.navn, "nb"))
        .map((p) => {
          const ord = [...p.dager.values()].reduce((s, m) => s + Math.min(m, normalDag), 0);
          const over = [...p.dager.values()].reduce((s, m) => s + Math.max(0, m - normalDag), 0);
          return [felt(p.navn), t2(ord), t2(over), ...koder.map((k) => t2(p.arter.get(k) ?? 0))].join(";");
        }),
    );
  }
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
  lagreFil(blob, `timer-${fra}-${til}.csv`);
}
