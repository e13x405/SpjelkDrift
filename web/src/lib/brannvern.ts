// Brannvern: opplysninger per bygg, øvelseslogg og status for alle bygg.
import { queryOptions } from "@tanstack/react-query";
import type { Schemas } from "@spjelkdrift/api";
import { api } from "./api";
import { krev } from "./drift";

export type Brannprofil = Schemas["FireProfile"];
export type Ovelse = Schemas["FireDrill"];
export type OvelseType = Schemas["DrillKind"];
export type Byggstatus = Schemas["FireSiteStatus"];

export const brannoversiktQuery = queryOptions({
  queryKey: ["brannvern", "oversikt"],
  queryFn: () => krev(api.GET("/api/brannvern/oversikt")),
});

export const ovelserQuery = (stedId?: string) =>
  queryOptions({
    queryKey: ["brannvern", "ovelser", stedId ?? ""],
    queryFn: () => krev(api.GET("/api/brannvern/ovelser", { params: { query: stedId ? { site_id: stedId } : {} } })),
  });

export const brannprofilQuery = (stedId: string) =>
  queryOptions({
    queryKey: ["brannvern", "profil", stedId],
    queryFn: () => krev(api.GET("/api/steder/{id}/brannvern", { params: { path: { id: stedId } } })),
  });

export const lagreBrannprofil = (stedId: string, body: Schemas["FireProfileInput"]) =>
  krev(api.PUT("/api/steder/{id}/brannvern", { params: { path: { id: stedId } }, body }));

export const lagOvelse = (body: Schemas["FireDrillInput"]) => krev(api.POST("/api/brannvern/ovelser", { body }));

export const slettOvelse = (id: string) => krev(api.DELETE("/api/brannvern/ovelser/{id}", { params: { path: { id } } }));

export async function lastNedBrannperm(stedId: string, stedNavn: string) {
  const { data, response } = await api.GET("/api/steder/{id}/brannperm", { params: { path: { id: stedId } }, parseAs: "blob" });
  if (!response.ok || !data) throw new Error(`Kunne ikke lage brannpermen (${response.status})`);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(data as Blob);
  a.download = `Brannperm - ${stedNavn}.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

export const ovelseTyper: { verdi: OvelseType; navn: string }[] = [
  { verdi: "evakuering", navn: "Evakuering" },
  { verdi: "slukking", navn: "Slukking" },
  { verdi: "varsling", navn: "Varsling" },
  { verdi: "gjennomgang", navn: "Gjennomgang" },
];
export const ovelseNavn = (k: OvelseType) => ovelseTyper.find((t) => t.verdi === k)?.navn ?? k;
