// FDV-dokumenter per sted (og objekt): bruksanvisninger, el-kontroll, tegninger, med valgfri utløpsdato.
import { queryOptions } from "@tanstack/react-query";
import type { Schemas } from "@spjelkdrift/api";
import { api } from "./api";
import { krev } from "./drift";

export type FdvDokument = Schemas["FdvDocument"];

export const stedDokumenterQuery = (stedId: string) =>
  queryOptions({
    queryKey: ["fdv", stedId],
    queryFn: () => krev(api.GET("/api/steder/{id}/dokumenter", { params: { path: { id: stedId } } })),
  });

export const utloperQuery = (dager = 60) =>
  queryOptions({
    queryKey: ["fdv", "utloper", dager],
    queryFn: () => krev(api.GET("/api/dokumenter/utloper", { params: { query: { dager } } })),
    retry: false,
  });

export const lastOppFdv = (stedId: string, fil: File) =>
  krev(
    api.POST("/api/steder/{id}/dokumenter", {
      params: { path: { id: stedId }, query: { filnavn: fil.name } },
      body: fil as unknown as number[],
      bodySerializer: (b) => b as unknown as BodyInit,
      headers: { "Content-Type": fil.type || "application/octet-stream" },
    }),
  );

export const endreFdv = (id: string, body: Schemas["DocumentUpdate"]) =>
  krev(api.PUT("/api/dokumenter/{id}", { params: { path: { id } }, body }));

export const slettFdv = (id: string) => krev(api.DELETE("/api/dokumenter/{id}", { params: { path: { id } } }));

/** Åpner PDF og bilder i ny fane, laster ned resten. */
export async function apneFdv(d: FdvDokument) {
  const visBar = d.content_type === "application/pdf" || d.content_type.startsWith("image/");
  const fane = visBar ? window.open("", "_blank") : null;
  const { data, response } = await api.GET("/api/dokumenter/{id}", { params: { path: { id: d.id } }, parseAs: "blob" });
  if (!response.ok || !data) {
    fane?.close();
    throw new Error(`Kunne ikke hente dokumentet (${response.status})`);
  }
  const url = URL.createObjectURL(data as Blob);
  if (fane) fane.location.href = url;
  else {
    const a = document.createElement("a");
    a.href = url;
    a.download = d.filename;
    a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function storrelse(b: number): string {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} kB`;
  return `${(b / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}

/** «Utløpt», «Går ut snart» (innen 60 dager) eller ingenting. */
export function utlopStatus(gyldigTil?: string | null): "utlopt" | "snart" | null {
  if (!gyldigTil) return null;
  const idag = new Date().toLocaleDateString("sv-SE");
  if (gyldigTil < idag) return "utlopt";
  const grense = new Date();
  grense.setDate(grense.getDate() + 60);
  return gyldigTil <= grense.toLocaleDateString("sv-SE") ? "snart" : null;
}
