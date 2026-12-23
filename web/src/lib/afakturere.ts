// «Å fakturere»: hva hver kunde skal betale, og svarene lederen gir for at summen skal bli riktig.
import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { avtalerQuery, krev, lagreAvtale, lagreSted } from "./drift";
import { isoDato, plussDager } from "./timer";
import type { Body, Sted, Svar } from "./typer";

export type AFakturere = Svar<"/api/sesongdrift/a-fakturere", "get">;
export type KundeSum = AFakturere["customers"][number];
export type Mangel = KundeSum["issues"][number];
export type Fakturalinje = KundeSum["lines"][number];
export type Fakturabesok = Fakturalinje["visits"][number];
export type Snofall = Svar<"/api/sesongdrift/a-fakturere/snofall", "get">[number];
export type NyPris = Body<"/api/sesongdrift/a-fakturere/pris", "post">;

export interface Periode {
  fra: string;
  til: string;
  navn: string;
}

export const aFakturereQuery = (fra: string, til: string) =>
  queryOptions({
    queryKey: ["a-fakturere", fra, til],
    queryFn: () => krev(api.GET("/api/sesongdrift/a-fakturere", { params: { query: { fra, til } } })),
  });

export const snofallQuery = queryOptions({
  queryKey: ["a-fakturere", "snofall"],
  queryFn: () => krev(api.GET("/api/sesongdrift/a-fakturere/snofall")),
});

export const settTid = (visits: { trip_id: string; site_id: string; minutes: number }[]) => krev(api.PUT("/api/sesongdrift/a-fakturere/tid", { body: { visits } }));
export const settPris = (body: NyPris) => krev(api.POST("/api/sesongdrift/a-fakturere/pris", { body }));

/** Startdato på en avtale som mangler det. Resten av avtalen er uendret. */
export async function settStartdato(qc: QueryClient, avtaleId: string, valid_from: string) {
  const a = (await qc.fetchQuery({ ...avtalerQuery, staleTime: 0 })).find((x) => x.id === avtaleId);
  if (!a) throw new Error("Fant ikke avtalen. Last siden på nytt.");
  return lagreAvtale(a.id, { ...a, valid_from });
}

/** Koble stedet til en kunde. Hele stedet sendes tilbake, så ingenting annet på det går tapt. */
export const settKunde = (s: Sted, customer_id: string) => lagreSted(s.id, { ...s, customer_id });

/** Det som gjør at summen ikke er riktig ennå. To priser på samme sted kan være meningen, så det er bare et notat. */
export const maSvares = (m: Mangel) => m.kind !== "to_priser";

/** Stedene uten kunde, én gang hver. Serveren gir én mangel per grunn, så et sted kan stå flere ganger. */
export function stederUtenKunde(data: AFakturere): Mangel[] {
  const ut = new Map<string, Mangel>();
  for (const m of data.without_customer) {
    const id = m.site_id ?? m.text;
    const visits = (ut.get(id)?.visits ?? 0) + (m.kind === "bor_sjekkes" ? 1 : m.visits);
    ut.set(id, { ...m, visits });
  }
  return [...ut.values()];
}

/** Så mange spørsmål må besvares før summen er ferdig, ett per kunde og ett per sted uten kunde. */
export const antallSvar = (data: AFakturere) => stederUtenKunde(data).length + data.customers.filter((k) => k.issues.some(maSvares)).length;

/** «22. desember», «21.–22. desember» eller «30. desember – 2. januar». */
export function visDager(fra: string, til: string): string {
  const [a, b] = [new Date(`${fra}T12:00`), new Date(`${til}T12:00`)];
  const hel = (d: Date) => d.toLocaleDateString("nb-NO", { day: "numeric", month: "long" });
  if (fra === til) return hel(a);
  return fra.slice(0, 7) === til.slice(0, 7) ? `${a.getDate()}.–${hel(b)}` : `${hel(a)} – ${hel(b)}`;
}

export const snofallPeriode = (s: Snofall): Periode => ({ fra: s.from, til: s.to, navn: visDager(s.from, s.to) });

/** Måneden `tilbake` måneder før nå. */
export function manedPeriode(tilbake: number, na = new Date()): Periode {
  const d = new Date(na.getFullYear(), na.getMonth() - tilbake, 1);
  const navn = d.toLocaleDateString("nb-NO", { month: "long", year: "numeric" });
  return { fra: isoDato(d), til: isoDato(plussDager(new Date(d.getFullYear(), d.getMonth() + 1, 1), -1)), navn: navn[0].toUpperCase() + navn.slice(1) };
}

/** Sesongen starter 1. juli, som på serveren, så en vinter aldri deles i to. */
export function sesongPeriode(tilbake: number, na = new Date()): Periode {
  const ar = (na.getMonth() >= 6 ? na.getFullYear() : na.getFullYear() - 1) - tilbake;
  return { fra: `${ar}-07-01`, til: `${ar + 1}-06-30`, navn: `Sesongen ${ar}/${String((ar + 1) % 100).padStart(2, "0")}` };
}

/** «1 250,50» → 125050 øre. Null når det ikke er et beløp over 0. */
export function tilOre(kroner: string): number | null {
  const v = Number(kroner.replace(/\s/g, "").replace(",", "."));
  return kroner.trim() && Number.isFinite(v) && v > 0 ? Math.round(v * 100) : null;
}
