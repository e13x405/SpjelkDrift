// «Det dere har fått gjort» på «I dag», kontrollrapporter på tvers av steder, og å sende filer videre.
import { queryOptions } from "@tanstack/react-query";
import type { Schemas } from "@spjelkdrift/api";
import { api } from "./api";
import { krev } from "./drift";
import { lagreFil } from "./kjerne";

export type Verdi = Schemas["DoneFigures"];
export type Kontrollrapport = Schemas["ControlReport"];

export const iso = (d: Date) => d.toLocaleDateString("sv-SE");

/** Første og siste dag i måneden, `forskyv` måneder fra nå (−1 = forrige måned). */
export function maaned(forskyv: number): { fra: string; til: string; navn: string } {
  const n = new Date();
  const fra = new Date(n.getFullYear(), n.getMonth() + forskyv, 1);
  const til = new Date(n.getFullYear(), n.getMonth() + forskyv + 1, 0);
  const navn = new Intl.DateTimeFormat("nb-NO", { month: "long" }).format(fra);
  return { fra: iso(fra), til: iso(til), navn };
}

export const verdiQuery = (fra: string, til: string) =>
  queryOptions({
    queryKey: ["verdi", fra, til],
    queryFn: () => krev(api.GET("/api/verdi", { params: { query: { fra, til } } })),
  });

export const kontrollrapporterQuery = (fra: string, til: string) =>
  queryOptions({
    queryKey: ["kontrollrapporter", fra, til],
    queryFn: () => krev(api.GET("/api/kontrollrapporter", { params: { query: { fra, til } } })),
  });

/** Fakturagrunnlaget som PDF. */
export async function fakturagrunnlagPdf(fra: string, til: string): Promise<{ blob: Blob; navn: string }> {
  const { data, response } = await api.GET("/api/sesongdrift/fakturagrunnlag.pdf", { params: { query: { fra, til } }, parseAs: "blob" });
  if (!response.ok || !data) throw new Error(`Kunne ikke lage PDF-en (${response.status})`);
  return { blob: data as Blob, navn: `fakturagrunnlag-${fra}-${til}.pdf` };
}

/** Fakturagrunnlaget som CSV til regnskapsprogrammet. */
export async function fakturagrunnlagCsv(fra: string, til: string): Promise<{ blob: Blob; navn: string }> {
  const { data, response } = await api.GET("/api/sesongdrift/fakturagrunnlag.csv", { params: { query: { fra, til } }, parseAs: "blob" });
  if (!response.ok || !data) throw new Error(`Kunne ikke lage filen (${response.status})`);
  return { blob: data as Blob, navn: `fakturagrunnlag-${fra}-${til}.csv` };
}

/** Kontrollrapporten for en runde som PDF. */
export async function kontrollrapportPdf(rundeId: string, sted: string, dato: string, detaljer = false): Promise<{ blob: Blob; navn: string }> {
  const { data, response } = await api.GET("/api/runder/{id}/rapport", { params: { path: { id: rundeId }, query: { detaljer } }, parseAs: "blob" });
  if (!response.ok || !data) throw new Error(`Kunne ikke lage rapporten (${response.status})`);
  const navn = sted.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").toLowerCase();
  return { blob: data as Blob, navn: `kontrollrapport${detaljer ? "-detaljert" : ""}-${navn}-${dato.slice(0, 10)}.pdf` };
}

export const lagre = (f: { blob: Blob; navn: string }) => lagreFil(f.blob, f.navn);

/**
 * Sender en fil videre. På telefon og nettbrett åpnes delingsarket med filen ved siden av e-post, SMS og
 * mer. På datamaskin lastes filen ned og e-postprogrammet åpnes med emne og tekst klare, så det bare
 * gjenstår å legge ved filen. Svaret sier hva som skjedde, så skjermen kan fortelle det.
 */
export async function send(
  fil: { blob: Blob; navn: string },
  opt: { til?: string | null; emne: string; tekst: string },
): Promise<"delt" | "e-post" | "avbrutt"> {
  const f = new File([fil.blob], fil.navn, { type: fil.blob.type });
  if (typeof navigator.canShare === "function" && navigator.canShare({ files: [f] })) {
    try {
      await navigator.share({ files: [f], title: opt.emne, text: opt.tekst });
      return "delt";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "avbrutt";
      // Faller tilbake til e-post under.
    }
  }
  lagreFil(fil.blob, fil.navn);
  const q = `subject=${encodeURIComponent(opt.emne)}&body=${encodeURIComponent(opt.tekst)}`;
  window.location.href = `mailto:${opt.til ? encodeURIComponent(opt.til) : ""}?${q}`;
  return "e-post";
}

export const sendtTekst = (r: Awaited<ReturnType<typeof send>>, navn: string) =>
  r === "e-post" ? `${navn} er lastet ned. Legg den ved e-posten som åpnet seg.` : r === "delt" ? "Sendt videre" : null;
