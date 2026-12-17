// Bygget: etasjer, utstyrstyper og enheter på et sted, og historikken til hver enhet.
import { queryOptions } from "@tanstack/react-query";
import type { Schemas } from "@spjelkdrift/api";
import { api } from "./api";
import { krev } from "./drift";
import { lagreFil } from "./kjerne";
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

// ---------- Tegninger ----------

export type Tegning = Schemas["Drawing"];
export type Endring = Schemas["SiteChange"];

/** Tegningen som objekt-URL (kallet trenger X-Org-Id, så <img src> rett mot API-et går ikke). */
export const tegningQuery = (etasjeId: string, filId: string) =>
  queryOptions({
    queryKey: ["tegning", etasjeId, filId],
    queryFn: async () => {
      const { data, response } = await api.GET("/api/etasjer/{id}/tegning", { params: { path: { id: etasjeId } }, parseAs: "blob" });
      if (!response.ok || !data) throw new Error("Fant ikke tegningen");
      return URL.createObjectURL(data as Blob);
    },
    staleTime: Infinity,
  });

/** Laster opp bildet og gir id-en. Tegningen tas i bruk med `settTegning`. */
export async function lastOppTegning(etasjeId: string, bilde: Blob): Promise<string> {
  const id = nyId();
  await krev(
    api.POST("/api/etasjer/{id}/tegning/fil", {
      params: { path: { id: etasjeId }, query: { id } },
      body: bilde as unknown as number[],
      bodySerializer: (b) => b as unknown as BodyInit,
      headers: { "Content-Type": bilde.type || "image/png" },
    }),
  );
  return id;
}

export const settTegning = (etasjeId: string, body: Schemas["DrawingInput"]) =>
  krev(api.PUT("/api/etasjer/{id}/tegning", { params: { path: { id: etasjeId } }, body }));

export const plasser = (stedId: string, body: Schemas["PlacementsInput"]) =>
  krev(api.PUT("/api/steder/{id}/bygget/plasseringer", { params: { path: { id: stedId } }, body }));

export const endringerQuery = (stedId: string) =>
  queryOptions({
    queryKey: ["bygget-endringer", stedId],
    queryFn: () => krev(api.GET("/api/steder/{id}/bygget/endringer", { params: { path: { id: stedId } } })),
  });

export const angre = (hendelseId: string) =>
  krev(api.POST("/api/objekthendelser/{id}/angre", { params: { path: { id: hendelseId } } }));

/** Fra piksler på tegningen til meter. */
export function tilMeter(t: Tegning, px: number, py: number): [number, number] {
  const sin = Math.sin(t.rotation);
  const cos = Math.cos(t.rotation);
  return [t.origin_x_m + t.m_per_px * (cos * px - sin * py), t.origin_y_m + t.m_per_px * (sin * px + cos * py)];
}

/** Fra meter til piksler på tegningen. */
export function tilPiksel(t: Tegning, x: number, y: number): [number, number] {
  const dx = (x - t.origin_x_m) / t.m_per_px;
  const dy = (y - t.origin_y_m) / t.m_per_px;
  const sin = Math.sin(t.rotation);
  const cos = Math.cos(t.rotation);
  return [cos * dx + sin * dy, -sin * dx + cos * dy];
}

/** Gjør en PDF (første side) eller et bilde om til et bilde vi kan lagre, med størrelsen i piksler. */
export async function bildeFraFil(fil: File): Promise<{ bilde: Blob; bredde: number; hoyde: number }> {
  if (fil.type === "application/pdf" || fil.name.toLowerCase().endsWith(".pdf")) {
    const pdfjs = await import("pdfjs-dist");
    const { default: worker } = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc = worker;
    const dok = await pdfjs.getDocument({ data: await fil.arrayBuffer() }).promise;
    const side = await dok.getPage(1);
    const v1 = side.getViewport({ scale: 1 });
    // Skarp nok til å zoome, men under 10 MB.
    const vp = side.getViewport({ scale: Math.min(4, 2400 / Math.max(v1.width, v1.height)) });
    const lerret = document.createElement("canvas");
    lerret.width = Math.round(vp.width);
    lerret.height = Math.round(vp.height);
    const g = lerret.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, lerret.width, lerret.height);
    await side.render({ canvas: lerret, canvasContext: g, viewport: vp }).promise;
    const bilde = await new Promise<Blob>((ok, feil) => lerret.toBlob((b) => (b ? ok(b) : feil(new Error("Kunne ikke lage bilde"))), "image/png"));
    return { bilde, bredde: lerret.width, hoyde: lerret.height };
  }
  if (!/^image\/(png|jpeg|webp)$/.test(fil.type)) throw new Error("Velg en PDF, PNG eller JPG");
  const url = URL.createObjectURL(fil);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { bilde: fil, bredde: img.naturalWidth, hoyde: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Kontrollrapporter

export type Runde = Schemas["RoundSummary"];

export const runderQuery = (stedId: string) =>
  queryOptions({
    queryKey: ["runder", stedId],
    queryFn: () => krev(api.GET("/api/steder/{id}/runder", { params: { path: { id: stedId } } })),
  });

/** Kontrollrapporten for en runde som PDF. */
export async function kontrollrapport(rundeId: string, stedNavn: string, dato: string, detaljer = false) {
  const { data, response } = await api.GET("/api/runder/{id}/rapport", { params: { path: { id: rundeId }, query: { detaljer } }, parseAs: "blob" });
  if (!response.ok || !data) throw new Error(`Kunne ikke lage rapporten (${response.status})`);
  const navn = stedNavn.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").toLowerCase();
  lagreFil(data as Blob, `kontrollrapport${detaljer ? "-detaljert" : ""}-${navn}-${dato.slice(0, 10)}.pdf`);
}
