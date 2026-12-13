// Vedlikeholdsplan: tiltak per år og sted, med kostnad og prioritet. Grunnlag for budsjett og styret.
import { queryOptions } from "@tanstack/react-query";
import type { Schemas } from "@spjelkdrift/api";
import { api } from "./api";
import { krev } from "./drift";

export type Tiltak = Schemas["MaintenanceItem"];
export type TiltakStatus = Schemas["MaintenanceStatus"];

export const tiltakQuery = (fraAr: number, tilAr: number, stedId?: string) =>
  queryOptions({
    queryKey: ["vedlikehold", fraAr, tilAr, stedId ?? ""],
    queryFn: () => krev(api.GET("/api/vedlikehold", { params: { query: { fra_ar: fraAr, til_ar: tilAr, ...(stedId ? { site_id: stedId } : {}) } } })),
  });

export const lagreTiltak = (id: string | null, body: Schemas["MaintenanceInput"]) =>
  id ? krev(api.PUT("/api/vedlikehold/{id}", { params: { path: { id } }, body })) : krev(api.POST("/api/vedlikehold", { body }));

export const slettTiltak = (id: string) => krev(api.DELETE("/api/vedlikehold/{id}", { params: { path: { id } } }));

export const tiltakTilOppgave = (id: string, body: Schemas["MaintenanceTaskInput"]) =>
  krev(api.POST("/api/vedlikehold/{id}/oppgave", { params: { path: { id } }, body }));

export async function lastNedPlan(stedId: string, stedNavn: string, ar = 10) {
  const { data, response } = await api.GET("/api/steder/{id}/vedlikeholdsplan", { params: { path: { id: stedId }, query: { ar } }, parseAs: "blob" });
  if (!response.ok || !data) throw new Error(`Kunne ikke lage planen (${response.status})`);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(data as Blob);
  a.download = `Vedlikeholdsplan - ${stedNavn}.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

export const prioritetValg = [
  { verdi: "1", navn: "Må gjøres", tone: "crit" as const },
  { verdi: "2", navn: "Bør gjøres", tone: "warn" as const },
  { verdi: "3", navn: "Kan vente", tone: "neutral" as const },
];

export const statusValg: { verdi: TiltakStatus; navn: string }[] = [
  { verdi: "planlagt", navn: "Planlagt" },
  { verdi: "utfort", navn: "Utført" },
  { verdi: "utsatt", navn: "Utsatt" },
];

/** «12 500» eller «12 500,50» til øre. Tomt gir null. */
export function kronerTilOre(tekst: string): number | null {
  const t = tekst.replace(/\s/g, "").replace(/kr/i, "").replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN;
}

export const oreTilKroner = (ore?: number | null) => (ore == null ? "" : String(ore / 100).replace(".", ","));
