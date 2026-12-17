// Kjernen: objekter, sjekklister, oppgaver og avvik med bilder.
import { queryOptions } from "@tanstack/react-query";
import type { Schemas } from "@spjelkdrift/api";
import { api } from "./api";
import { krev } from "./drift";
import { nyId } from "./uuid";

export type Objekt = Schemas["Objekt"];
export type Sjekkliste = Schemas["ChecklistTemplate"];
export type Sjekkpunkt = Schemas["ChecklistItem"];
export type Oppgave = Schemas["Task"];
export type OppgaveStatus = Schemas["TaskStatus"];
export type Avvik = Schemas["Deviation"];
export type AvvikStatus = Schemas["DeviationStatus"];
export type Alvor = Schemas["Severity"];

export const objekterQuery = queryOptions({
  queryKey: ["objekter"],
  queryFn: () => krev(api.GET("/api/objekter")),
});

/** Sist utført og neste forfall for ett objekt. */
export const objektQuery = (id: string) =>
  queryOptions({ queryKey: ["objekter", id], queryFn: () => krev(api.GET("/api/objekter/{id}", { params: { path: { id } } })) });

/** QR-etiketter (A4-PDF) for objektene, alle eller på ett sted. Lenken i QR-koden går til denne web-appen. */
export async function objektEtiketter(opt: { site_id?: string; navn?: string } = {}) {
  const { data, response } = await api.GET("/api/objekter/etiketter", { params: { query: { base: window.location.origin, site_id: opt.site_id } }, parseAs: "blob" });
  if (!response.ok || !data) throw new Error(`Kunne ikke lage etikettene (${response.status})`);
  lagreFil(data as Blob, `qr-etiketter${opt.navn ? "-" + filnavn(opt.navn) : ""}.pdf`);
}

export const lagreObjekt = (id: string | null, body: Schemas["ObjectInput"]) =>
  id
    ? krev(api.PUT("/api/objekter/{id}", { params: { path: { id } }, body }))
    : krev(api.POST("/api/objekter", { body }));

export const sjekklisterQuery = queryOptions({
  queryKey: ["sjekklister"],
  queryFn: () => krev(api.GET("/api/sjekklister")),
});

export const lagreSjekkliste = (id: string | null, body: Schemas["ChecklistTemplateInput"]) =>
  id
    ? krev(api.PUT("/api/sjekklister/{id}", { params: { path: { id } }, body }))
    : krev(api.POST("/api/sjekklister", { body }));

export const oppgaverQuery = (status?: OppgaveStatus) =>
  queryOptions({
    queryKey: ["oppgaver", status ?? "aktive"],
    queryFn: () => krev(api.GET("/api/oppgaver", { params: { query: status ? { status } : {} } })),
  });

export const oppgaveQuery = (id: string) =>
  queryOptions({
    queryKey: ["oppgave", id],
    queryFn: () => krev(api.GET("/api/oppgaver/{id}", { params: { path: { id } } })),
  });

export const lagreOppgave = (id: string | null, body: Schemas["TaskInput"]) =>
  id
    ? krev(api.PUT("/api/oppgaver/{id}", { params: { path: { id } }, body }))
    : krev(api.POST("/api/oppgaver", { body }));

export const avbrytOppgave = (id: string) => krev(api.POST("/api/oppgaver/{id}/avbryt", { params: { path: { id } } }));

export const avvikQuery = (status?: AvvikStatus) =>
  queryOptions({
    queryKey: ["avvik", status ?? "apen"],
    queryFn: () => krev(api.GET("/api/avvik", { params: { query: status ? { status } : {} } })),
  });

export const lagAvvik = (body: Omit<Schemas["NewDeviation"], "id">) =>
  krev(api.POST("/api/avvik", { body: { ...body, id: nyId() } }));

export const endreAvvik = (id: string, body: Schemas["DeviationUpdate"]) =>
  krev(api.PUT("/api/avvik/{id}", { params: { path: { id } }, body }));

export const lukkAvvik = (id: string, note: string) =>
  krev(api.POST("/api/avvik/{id}/lukk", { params: { path: { id } }, body: { note: note.trim() || null } }));

/** Gjør om et bilde til JPEG (maks 2000 px på lengste side), som serveren tar imot. */
export async function tilJpeg(fil: File): Promise<Blob> {
  const bilde = await createImageBitmap(fil);
  const skala = Math.min(1, 2000 / Math.max(bilde.width, bilde.height));
  const lerret = document.createElement("canvas");
  lerret.width = Math.round(bilde.width * skala);
  lerret.height = Math.round(bilde.height * skala);
  lerret.getContext("2d")!.drawImage(bilde, 0, 0, lerret.width, lerret.height);
  bilde.close();
  return new Promise((ok, feil) => lerret.toBlob((b) => (b ? ok(b) : feil(new Error("Kunne ikke lese bildet."))), "image/jpeg", 0.85));
}

const somRaa = { bodySerializer: (b: unknown) => b as BodyInit, headers: { "Content-Type": "image/jpeg" } };

export async function leggBildePaOppgave(id: string, fil: File) {
  const jpeg = await tilJpeg(fil);
  return krev(api.POST("/api/oppgaver/{id}/bilder", { params: { path: { id }, query: { id: nyId() } }, body: jpeg as unknown as never, ...somRaa }));
}

/** Kunden legger ved et bilde på sin egen forespørsel (høyst 5, innen ett døgn). */
export async function leggBildePaForesporsel(id: string, fil: File) {
  const jpeg = await tilJpeg(fil);
  return krev(api.POST("/api/kundeside/foresporsler/{id}/bilder", { params: { path: { id }, query: { id: nyId() } }, body: jpeg as unknown as never, ...somRaa }));
}

export async function leggBildePaAvvik(id: string, fil: File) {
  const jpeg = await tilJpeg(fil);
  return krev(api.POST("/api/avvik/{id}/bilder", { params: { path: { id }, query: { id: nyId() } }, body: jpeg as unknown as never, ...somRaa }));
}

/** Bildet som objekt-URL (kallet trenger X-Org-Id). */
export const bildeQuery = (id: string) =>
  queryOptions({
    queryKey: ["bilde", id],
    queryFn: async () => {
      const { data, response } = await api.GET("/api/bilder/{id}", { params: { path: { id } }, parseAs: "blob" });
      if (!response.ok || !data) throw new Error("Fant ikke bildet");
      return URL.createObjectURL(data as Blob);
    },
    staleTime: Infinity,
  });

export const oppgaveStatusTekst: Record<OppgaveStatus, string> = {
  apen: "Åpen",
  pagar: "Pågår",
  utfort: "Utført",
  avbrutt: "Avbrutt",
};

export const alvorTekst: Record<Alvor, string> = { lav: "Lav", middels: "Middels", hoy: "Høy" };
export const alvorValg: { verdi: Alvor; navn: string }[] = [
  { verdi: "lav", navn: "Lav" },
  { verdi: "middels", navn: "Middels" },
  { verdi: "hoy", navn: "Høy" },
];

export const sjekkpunktTyper: { verdi: Sjekkpunkt["kind"]; navn: string }[] = [
  { verdi: "sjekk", navn: "OK / ikke OK" },
  { verdi: "tall", navn: "Tall" },
  { verdi: "tekst", navn: "Tekst" },
];

export const dato = (d: string) => new Date(d).toLocaleDateString("nb-NO", { day: "numeric", month: "short", year: "numeric" });
export const idag = () => new Date().toLocaleDateString("sv-SE");
export const forfalt = (frist?: string | null) => !!frist && frist < idag();

export type Bruker = Schemas["OrgUser"];
export type Plan = Schemas["Plan"];
export type Intervall = Schemas["IntervalUnit"];

export const brukereQuery = queryOptions({
  queryKey: ["brukere"],
  queryFn: () => krev(api.GET("/api/org/brukere")),
  staleTime: 5 * 60_000,
});

export const planerQuery = queryOptions({
  queryKey: ["planer"],
  queryFn: () => krev(api.GET("/api/planer")),
});

/** Årsvisningen: faste oppgaver og kontroll av utstyret per sted, med utført, forfalt og planlagt. */
export type Arsrad = Schemas["YearRow"];
export type Arspost = Schemas["YearEntry"];
export const arshjulQuery = (ar: number) =>
  queryOptions({
    queryKey: ["arshjul", ar],
    queryFn: () => krev(api.GET("/api/arshjul", { params: { query: { ar } } })),
  });

export const lagrePlan = (id: string | null, body: Schemas["PlanInput"]) =>
  id
    ? krev(api.PUT("/api/planer/{id}", { params: { path: { id } }, body }))
    : krev(api.POST("/api/planer", { body }));

export const intervallValg: { verdi: Intervall; navn: string; flertall: string }[] = [
  { verdi: "dag", navn: "dag", flertall: "dager" },
  { verdi: "uke", navn: "uke", flertall: "uker" },
  { verdi: "maaned", navn: "måned", flertall: "måneder" },
  { verdi: "aar", navn: "år", flertall: "år" },
];

export function intervallTekst(n: number, enhet: Intervall): string {
  const v = intervallValg.find((x) => x.verdi === enhet)!;
  if (n === 1) return enhet === "aar" ? "Hvert år" : enhet === "dag" ? "Hver dag" : `Hver ${v.navn}`;
  return `Hver ${n}. ${v.navn}`;
}

/** Neste forfall etter `dato` (YYYY-MM-DD) for et intervall. Måneder holder dagen så godt det går. */
export function leggTil(dato: string, n: number, enhet: Intervall): string {
  const [a, m, d] = dato.split("-").map(Number);
  const t = new Date(Date.UTC(a, m - 1, d));
  if (enhet === "dag") t.setUTCDate(t.getUTCDate() + n);
  else if (enhet === "uke") t.setUTCDate(t.getUTCDate() + 7 * n);
  else {
    const maaneder = enhet === "aar" ? 12 * n : n;
    const maal = new Date(Date.UTC(a, m - 1 + maaneder, 1));
    const siste = new Date(Date.UTC(maal.getUTCFullYear(), maal.getUTCMonth() + 1, 0)).getUTCDate();
    maal.setUTCDate(Math.min(d, siste));
    return maal.toISOString().slice(0, 10);
  }
  return t.toISOString().slice(0, 10);
}

export const brukerValg = (brukere: Bruker[] | undefined) =>
  (brukere ?? []).map((b) => ({ id: b.id, navn: b.name, detalj: rolleTekst[b.role] ?? b.role }));

export const rolleTekst: Record<string, string> = {
  administrator: "Administrator",
  driftsleder: "Driftsleder",
  feltarbeider: "Feltarbeider",
  forvalter: "Forvalter",
  brannvernleder: "Brannvernleder",
  leverandor: "Leverandør",
  leser: "Leser",
  kunde: "Kunde",
};

export type FerdigSjekkliste = Schemas["ReadyTemplate"];

export const bibliotekQuery = queryOptions({
  queryKey: ["sjekklister", "bibliotek"],
  queryFn: () => krev(api.GET("/api/sjekklister/bibliotek")),
});

export const taIBruk = (key: string) => krev(api.POST("/api/sjekklister/bibliotek/{key}", { params: { path: { key } } }));

/** Sender CSV-filen som den er; serveren tåler også eldre Excel-filer (Windows-1252). */
export const importerObjekter = (fil: File, prov: boolean) =>
  krev(
    api.POST("/api/objekter/import", {
      params: { query: { prov } },
      body: fil as unknown as string,
      bodySerializer: (b) => b as BodyInit,
      headers: { "Content-Type": "text/csv" },
    }),
  );

/** Lager PDF-rapport for et sted og åpner den. */
export async function stedRapport(id: string, navn: string, fra: string, til: string) {
  const { data, response } = await api.GET("/api/steder/{id}/rapport", { params: { path: { id }, query: { fra, til } }, parseAs: "blob" });
  if (!response.ok || !data) throw new Error(`Kunne ikke lage rapporten (${response.status})`);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(data as Blob);
  a.download = `rapport-${navn.replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase()}-${fra}-${til}.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export const svarKunde = (id: string, reply: string) =>
  krev(api.PUT("/api/oppgaver/{id}/svar", { params: { path: { id } }, body: { reply } }));

// HMS: uønskede hendelser.
export type Hendelse = Schemas["Incident"];
export type HendelseType = Schemas["IncidentKind"];

export const hendelseTyper: { verdi: HendelseType; navn: string }[] = [
  { verdi: "personskade", navn: "Personskade" },
  { verdi: "nestenulykke", navn: "Nestenulykke" },
  { verdi: "materiellskade", navn: "Materiellskade" },
  { verdi: "miljo", navn: "Miljø" },
  { verdi: "annet", navn: "Annet" },
];
export const hendelseTypeNavn = (k: HendelseType) => hendelseTyper.find((t) => t.verdi === k)?.navn ?? k;

export const hendelserQuery = (status?: AvvikStatus) =>
  queryOptions({
    queryKey: ["hendelser", status ?? "alle"],
    queryFn: () => krev(api.GET("/api/hms/hendelser", { params: { query: { status } } })),
  });

export const meldHendelse = (body: Omit<Schemas["NewIncident"], "id">) =>
  krev(api.POST("/api/hms/hendelser", { body: { ...body, id: nyId() } }));

export const endreHendelse = (id: string, body: Schemas["IncidentUpdate"]) =>
  krev(api.PUT("/api/hms/hendelser/{id}", { params: { path: { id } }, body }));

export const lukkHendelse = (id: string, note: string) =>
  krev(api.POST("/api/hms/hendelser/{id}/lukk", { params: { path: { id } }, body: { note: note.trim() || null } }));

export async function leggBildePaHendelse(id: string, fil: File) {
  const jpeg = await tilJpeg(fil);
  return krev(api.POST("/api/hms/hendelser/{id}/bilder", { params: { path: { id }, query: { id: nyId() } }, body: jpeg as unknown as never, ...somRaa }));
}

export async function hmsRapport(ar: number) {
  const { data, response } = await api.GET("/api/hms/rapport", { params: { query: { ar } }, parseAs: "blob" });
  if (!response.ok || !data) throw new Error(`Kunne ikke lage rapporten (${response.status})`);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(data as Blob);
  a.download = `hms-arsrapport-${ar}.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Lagrer en blob som fil i nettleseren. */
export function lagreFil(blob: Blob, navn: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = navn;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

const filnavn = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").toLowerCase();

/** Arbeidsrapport for en utført oppgave (PDF med sjekkliste og bilder), til kunden eller tilsynet. */
export async function oppgaveRapport(id: string, tittel: string) {
  const { data, response } = await api.GET("/api/oppgaver/{id}/rapport", { params: { path: { id } }, parseAs: "blob" });
  if (!response.ok || !data) throw new Error(`Kunne ikke lage rapporten (${response.status})`);
  lagreFil(data as Blob, `arbeidsrapport-${filnavn(tittel)}.pdf`);
}

/** Avviksrapport som PDF: alle avvik meldt i perioden, for ett sted eller hele bedriften. */
export async function avvikRapport(opt: { fra?: string; til?: string; site_id?: string; navn?: string }) {
  const { navn, ...query } = opt;
  const { data, response } = await api.GET("/api/avvik/rapport", { params: { query }, parseAs: "blob" });
  if (!response.ok || !data) throw new Error(`Kunne ikke lage rapporten (${response.status})`);
  lagreFil(data as Blob, `avviksrapport${navn ? "-" + filnavn(navn) : ""}${query.fra ? "-" + query.fra : ""}${query.til ? "-" + query.til : ""}.pdf`);
}
