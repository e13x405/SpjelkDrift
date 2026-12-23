// Oppgaver og avvik på telefonen. Alt feltarbeideren gjør lagres lokalt først og sendes når det er dekning,
// på samme måte som GPS-punktene. Serveren tåler at samme kall kommer flere ganger.
import type { Schemas } from "@spjelkdrift/api";
import { File, Directory, Paths } from "expo-file-system";
import * as Crypto from "expo-crypto";
import * as lager from "./lager";
import { ApiFeil, erEndelig, IkkeKontakt, hent } from "./sesongdrift";
import { api, baseUrl, hentLegitimasjon } from "./session";

export type Oppgave = Schemas["Task"];
export type Svar = Schemas["Answer"];
export type Alvorlighet = Schemas["Severity"];
export type NyttAvvik = Schemas["NewDeviation"];
export type NyHendelse = Schemas["NewIncident"];
export type Hendelsestype = Schemas["IncidentKind"];
export type Avvik = Schemas["Deviation"];
export type Maskin = Schemas["Equipment"];

/** Lokale bilder som venter på å bli sendt. Ligger i dokumentmappen, så systemet ikke rydder dem bort. */
const bildemappe = () => {
  const d = new Directory(Paths.document, "bilder");
  if (!d.exists) d.create({ intermediates: true });
  return d;
};

const OPPGAVER = "oppgaver";
const utkastNokkel = (id: string) => `utkast:${id}`;

/** Oppgaver fra serveren, med det som venter i køen lagt oppå (startet, ferdig, nye bilder). */
export async function lokaleOppgaver(): Promise<Oppgave[]> {
  const liste = (await lager.lesNokkel<Oppgave[]>(OPPGAVER)) ?? [];
  const ko = await lager.oppgaveKo();
  return liste.map((o) => {
    let ny = o;
    for (const k of ko) {
      if (k.ref !== o.id && !(k.kind === "bilde" && JSON.parse(k.body).id === o.id)) continue;
      if (k.kind === "start" && ny.status === "apen") ny = { ...ny, status: "pagar" };
      if (k.kind === "ferdig") ny = { ...ny, status: "utfort" };
    }
    return ny;
  });
}

/** Henter oppgavene fra serveren og lagrer dem. Gir false uten dekning (listen på telefonen gjelder da). */
export async function hentOppgaver(): Promise<boolean> {
  try {
    const liste = await hent(({ signal, header }) => api.GET("/api/oppgaver", { params: { header }, signal }));
    await lager.skrivMellomlager(OPPGAVER, liste);
    lager.varsle();
    return true;
  } catch (e) {
    if (e instanceof IkkeKontakt) return false;
    throw e;
  }
}

const AVVIK = "avvik";

/** Åpne avvik fra serveren, med lukking som venter i køen lagt oppå. */
export async function lokaleAvvik(): Promise<Avvik[]> {
  const liste = (await lager.lesNokkel<Avvik[]>(AVVIK)) ?? [];
  const lukket = new Set((await lager.oppgaveKo()).filter((k) => k.kind === "lukk_avvik").map((k) => k.ref));
  return liste.filter((a) => !lukket.has(a.id));
}

/** Henter åpne avvik og lagrer dem. Gir false uten dekning. */
export async function hentAvvik(): Promise<boolean> {
  try {
    const liste = await hent(({ signal, header }) => api.GET("/api/avvik", { params: { header }, signal }));
    await lager.skrivMellomlager(AVVIK, liste);
    lager.varsle();
    return true;
  } catch (e) {
    if (e instanceof IkkeKontakt) return false;
    throw e;
  }
}

/** Legger bildene og lukkingen i køen. Bildene sendes først, så de hører til avviket når det lukkes. */
export async function lukkAvvik(id: string, notat: string, bilder: string[]) {
  for (const fil of bilder) await lager.leggIOppgaveKo("bilde", Crypto.randomUUID(), { mal: "avvik", id }, fil);
  await lager.leggIOppgaveKo("lukk_avvik", id, { note: notat.trim() || null } satisfies Schemas["CloseInput"]);
}

const MASKINER = "maskiner";

/** Maskinene fra serveren, med avlesninger og service som venter i køen lagt oppå. */
export async function lokaleMaskiner(): Promise<Maskin[]> {
  const liste = (await lager.lesNokkel<Maskin[]>(MASKINER)) ?? [];
  const ko = await lager.oppgaveKo();
  return liste.map((m) => {
    let ny = m;
    for (const k of ko) {
      if (k.ref !== m.id) continue;
      const b = JSON.parse(k.body);
      if (k.kind === "avlesning" && b.value >= (ny.meter_value ?? 0)) ny = { ...ny, meter_value: b.value, meter_read_at: b.read_at };
      if (k.kind === "service") ny = { ...ny, service_status: "ok", service_remaining: ny.service_interval ?? null };
    }
    return ny;
  });
}

export async function hentMaskiner(): Promise<boolean> {
  try {
    const liste = await hent(({ signal, header }) => api.GET("/api/maskiner", { params: { header }, signal }));
    await lager.skrivMellomlager(MASKINER, liste);
    lager.varsle();
    return true;
  } catch (e) {
    if (e instanceof IkkeKontakt) return false;
    throw e;
  }
}

export async function lesAvTeller(maskinId: string, verdi: number) {
  await lager.leggIOppgaveKo("avlesning", maskinId, {
    id: Crypto.randomUUID(),
    value: verdi,
    read_at: new Date().toISOString(),
  } satisfies Schemas["ReadingInput"]);
}

export async function forService(maskinId: string, notat: string) {
  await lager.leggIOppgaveKo("service", maskinId, {
    id: Crypto.randomUUID(),
    note: notat.trim() || null,
  } satisfies Schemas["ServiceInput"]);
}

/** Det som er fylt ut så langt. `punktBilder` er bilder av feilen på et punkt med avvik, per punkt-id. */
export type Utkast = { svar: Svar[]; notat: string; bilder: string[]; punktBilder?: Record<string, string[]> };

export async function lesUtkast(id: string): Promise<Utkast> {
  return (await lager.lesNokkel<Utkast>(utkastNokkel(id))) ?? { svar: [], notat: "", bilder: [], punktBilder: {} };
}

export async function lagreUtkast(id: string, u: Utkast) {
  await lager.skrivMellomlager(utkastNokkel(id), u);
}

/** Kopierer bildet fra kamera eller bildebibliotek til appens egen mappe og gir tilbake den nye adressen. */
export async function taVarePaBilde(uri: string): Promise<string> {
  const fra = new File(uri);
  const til = new File(bildemappe(), `${Crypto.randomUUID()}.${fra.extension.replace(".", "") || "jpg"}`);
  await fra.copy(til);
  return til.uri;
}

export async function startOppgave(id: string) {
  // Tidspunktet tas med, så timene blir riktige selv om «Start» sendes senere (uten dekning).
  await lager.leggIOppgaveKo("start", id, { started_at: new Date().toISOString() } satisfies Schemas["StartInput"]);
}

/** Legger «Ferdig» og bildene i køen, og sletter utkastet. Hvert punkt med avvik får en avviks-id her, så
 * bildene av feilen kan sendes til avviket etter at «Ferdig» har laget det på serveren. */
export async function fullforOppgave(id: string, u: Utkast) {
  for (const fil of u.bilder) {
    await lager.leggIOppgaveKo("bilde", Crypto.randomUUID(), { mal: "oppgave", id }, fil);
  }
  const svar = u.svar.map((s) =>
    s.ok === false ? { ...s, deviation_id: s.deviation_id ?? Crypto.randomUUID() } : { ...s, deviation_id: null, fixed: null },
  );
  await lager.leggIOppgaveKo("ferdig", id, {
    answers: svar,
    note: u.notat.trim() || null,
    completed_at: new Date().toISOString(),
  } satisfies Schemas["CompleteInput"]);
  for (const s of svar) {
    if (s.ok !== false || !s.deviation_id) continue;
    for (const fil of u.punktBilder?.[s.item_id] ?? []) {
      await lager.leggIOppgaveKo("bilde", Crypto.randomUUID(), { mal: "avvik", id: s.deviation_id }, fil);
    }
  }
  await lager.slettNokkel(utkastNokkel(id));
}

export async function meldAvvik(avvik: Omit<NyttAvvik, "id" | "reported_at">, bilder: string[]) {
  const id = Crypto.randomUUID();
  await lager.leggIOppgaveKo("avvik", id, { ...avvik, id, reported_at: new Date().toISOString() } satisfies NyttAvvik);
  for (const fil of bilder) await lager.leggIOppgaveKo("bilde", Crypto.randomUUID(), { mal: "avvik", id }, fil);
}

/** Uønsket hendelse (HMS). Lagres på telefonen og sendes når det er dekning, med tidspunktet da den ble meldt. */
export async function meldHendelse(h: Omit<NyHendelse, "id" | "occurred_at">, bilder: string[]) {
  const id = Crypto.randomUUID();
  await lager.leggIOppgaveKo("hendelse", id, { ...h, id, occurred_at: new Date().toISOString() } satisfies NyHendelse);
  for (const fil of bilder) await lager.leggIOppgaveKo("bilde", Crypto.randomUUID(), { mal: "hendelse", id }, fil);
}

/** Behov i vedlikeholdsplanen. Lagres på telefonen og sendes når det er dekning; id fra appen, så det tåler å sendes på nytt. */
export async function meldBehov(b: Omit<Schemas["NewNeed"], "id">, bilder: string[]) {
  const id = Crypto.randomUUID();
  await lager.leggIOppgaveKo("behov", id, { ...b, id } satisfies Schemas["NewNeed"]);
  for (const fil of bilder) await lager.leggIOppgaveKo("bilde", Crypto.randomUUID(), { mal: "behov", id }, fil);
}

/** Brannøvelse. Lagres på telefonen og sendes når det er dekning. */
export async function forOvelse(o: Omit<Schemas["FireDrillInput"], "id">) {
  const id = Crypto.randomUUID();
  await lager.leggIOppgaveKo("ovelse", id, { ...o, id } satisfies Schemas["FireDrillInput"]);
}

/** Ny oppgave fra driftsleder i felt. Lagres på telefonen og sendes når det er dekning, bildene etterpå. */
export async function nyOppgave(o: Omit<Schemas["TaskInput"], "id">, bilder: string[]) {
  const id = Crypto.randomUUID();
  await lager.leggIOppgaveKo("ny_oppgave", id, { ...o, id } satisfies Schemas["TaskInput"]);
  for (const fil of bilder) await lager.leggIOppgaveKo("bilde", Crypto.randomUUID(), { mal: "oppgave", id }, fil);
}

/** Timer ført for hånd. Lagres på telefonen og sendes når det er dekning. */
export async function forTime(t: Omit<Schemas["NewTimeEntry"], "id">) {
  const id = Crypto.randomUUID();
  await lager.leggIOppgaveKo("time", id, { ...t, id } satisfies Schemas["NewTimeEntry"]);
}

export const FRAVAER: Record<Schemas["AbsenceKind"], string> = {
  ferie: "Ferie",
  sykdom: "Sykdom",
  egenmelding: "Egenmelding",
  avspasering: "Avspasering",
  permisjon: "Permisjon",
};

/** Fravær (ferie, sykdom …) for den innloggede. Går i køen som timene. */
export async function forFravaer(f: Omit<Schemas["AbsenceInput"], "id" | "user_id">) {
  const id = Crypto.randomUUID();
  await lager.leggIOppgaveKo("fravaer", id, { ...f, id } satisfies Schemas["AbsenceInput"]);
}

/** Lønnsartene til bedriften, husket til neste gang det ikke er dekning. Tom liste = ingen i bruk. */
export async function lonnsarter(): Promise<Schemas["WageType"][]> {
  try {
    const l = await hent(({ signal, header }) => api.GET("/api/org/lonnsarter", { params: { header }, signal }));
    await lager.skrivMellomlager("lonnsarter", l);
    return l;
  } catch {
    return (await lager.lesNokkel<Schemas["WageType"][]>("lonnsarter")) ?? [];
  }
}

/** Svar på utkall. Går i køen, så svaret kommer fram selv om dekningen er dårlig der man står. */
export async function svarUtkall(id: string, svar: Schemas["AnswerInput"]) {
  await lager.leggIOppgaveKo("utkall_svar", id, svar);
}

/** Et avvik på turen som har et punkt i kartet. */
export type LagretAvvik = { id: string; lat: number; lon: number; kind: Schemas["PhotoKind"] | null };
type Turavvik = { tur: string; avvik: LagretAvvik[] };
/** Bare for turen som pågår, så listen blir borte når neste tur får sitt første avvik. */
const TURAVVIK = "turavvik";

export async function lesTuravvik(tripId: string): Promise<LagretAvvik[]> {
  const t = await lager.lesNokkel<Turavvik>(TURAVVIK);
  return t?.tur === tripId ? t.avvik : [];
}

/** Bilde av et avvik på brøyteturen. Uten `site_id` hører det ikke til et sted, og blir bare med i den interne rapporten. */
export async function lagreTurbilde(
  tripId: string,
  b: { site_id: string | null; at: string; kind: LagretAvvik["kind"]; punkt: { lat: number; lon: number } | null },
  fil: string,
): Promise<string> {
  const id = Crypto.randomUUID();
  const { punkt, ...resten } = b;
  await lager.leggIOppgaveKo("bilde", id, { mal: "tur", id: tripId, ...resten, ...punkt }, fil);
  if (punkt) await lager.skrivMellomlager(TURAVVIK, { tur: tripId, avvik: [...(await lesTuravvik(tripId)), { id, ...punkt, kind: b.kind }] });
  return id;
}

/** «Angre» på et bilde fra turen. Det kan være sendt eller på vei, så serveren får alltid beskjed. */
export async function slettTurbilde(id: string) {
  const fil = await lager.angreBilde(id);
  await lager.leggIOppgaveKo("slett_turbilde", id, {});
  const t = await lager.lesNokkel<Turavvik>(TURAVVIK);
  if (t) await lager.skrivMellomlager(TURAVVIK, { ...t, avvik: t.avvik.filter((a) => a.id !== id) });
  const file = fil ? new File(fil) : null;
  if (file?.exists) file.delete();
}

type BildeMal = { mal: "oppgave" | "avvik" | "hendelse" | "behov" | "tur"; site_id?: string | null; at?: string; kind?: string | null; lat?: number; lon?: number };

async function lastOppBilde({ mal, site_id, at, kind, lat, lon }: BildeMal, id: string, bildeId: string, fil: string) {
  const leg = await hentLegitimasjon();
  if (!leg) throw new ApiFeil(401, "Ikke logget inn");
  let file = new File(fil);
  // iPhone gir appen en ny mappe når den oppdateres. Bildet er med, men adressen vi lagret, er gammel.
  if (!file.exists) file = new File(bildemappe(), fil.split("/").pop() ?? "");
  if (!file.exists) return; // Slettet fra telefonen. Ikke noe å sende.
  const sti = mal === "oppgave" ? "oppgaver" : mal === "avvik" ? "avvik" : mal === "behov" ? "behov" : mal === "tur" ? "sesongdrift/turer" : "hms/hendelser";
  const mer = `${site_id ? `&site_id=${site_id}` : ""}${at ? `&at=${encodeURIComponent(at)}` : ""}${kind ? `&kind=${kind}` : ""}${lat != null && lon != null ? `&lat=${lat}&lon=${lon}` : ""}`;
  const kontroll = new AbortController();
  const timer = setTimeout(() => kontroll.abort(), 60_000);
  let svar: Response;
  try {
    svar = await fetch(`${baseUrl}/api/${sti}/${id}/bilder?id=${bildeId}${mer}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${leg.token}`, "x-org-id": leg.orgId, "Content-Type": "image/jpeg" },
      body: file,
      signal: kontroll.signal,
    });
  } catch {
    throw new IkkeKontakt("Ingen kontakt med serveren");
  } finally {
    clearTimeout(timer);
  }
  if (!svar.ok) throw new ApiFeil(svar.status, `Bildet ble ikke sendt (${svar.status})`);
  if (file.exists) file.delete();
}

const NAVN: Record<lager.OppgaveKoRad["kind"], string> = {
  start: "Start av oppgave",
  ferdig: "Ferdigmelding",
  avvik: "Avvik",
  lukk_avvik: "Lukking av avvik",
  hendelse: "Uønsket hendelse",
  behov: "Behov",
  ovelse: "Brannøvelse",
  avlesning: "Avlesning",
  service: "Service",
  ny_oppgave: "Ny oppgave",
  time: "Timeføring",
  utkall_svar: "Svar på utkall",
  fravaer: "Fravær",
  bilde: "Bilde",
  slett_turbilde: "Sletting av bilde",
  kontroll: "Kontroll av en enhet",
  runde_ferdig: "Avslutning av runden",
  enhet_hendelse: "Endring på en enhet",
  ny_enhet: "Ny enhet",
};

/** Kort tekst om hva som ikke ble lagret, så personen kjenner det igjen. */
async function beskriv(op: lager.OppgaveKoRad, body: Record<string, unknown>): Promise<string> {
  const navn = NAVN[op.kind];
  if (typeof body.title === "string" && body.title) return `${navn}: ${body.title}`;
  if (op.kind === "time" && typeof body.start === "string" && typeof body.end === "string") {
    const k = (s: string) => new Date(s).toLocaleString("nb-NO", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    return `${navn} ${k(body.start)}–${new Date(body.end).toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" })}`;
  }
  const oppgave = ((await lager.lesNokkel<Oppgave[]>(OPPGAVER)) ?? []).find((o) => o.id === op.ref);
  return oppgave ? `${navn}: ${oppgave.title}` : navn;
}

async function sendOp(op: lager.OppgaveKoRad) {
  const body = JSON.parse(op.body);
  try {
    if (op.kind === "start") {
      await hent(({ signal, header }) =>
        api.POST("/api/oppgaver/{id}/start", { params: { header, path: { id: op.ref } }, body, signal }),
      );
    } else if (op.kind === "ferdig") {
      await hent(({ signal, header }) =>
        api.POST("/api/oppgaver/{id}/ferdig", { params: { header, path: { id: op.ref } }, body, signal }),
      );
    } else if (op.kind === "avvik") {
      await hent(({ signal, header }) => api.POST("/api/avvik", { params: { header }, body, signal }));
    } else if (op.kind === "avlesning") {
      await hent(({ signal, header }) =>
        api.POST("/api/maskiner/{id}/avlesning", { params: { header, path: { id: op.ref } }, body, signal }),
      );
    } else if (op.kind === "service") {
      await hent(({ signal, header }) =>
        api.POST("/api/maskiner/{id}/service", { params: { header, path: { id: op.ref } }, body, signal }),
      );
    } else if (op.kind === "lukk_avvik") {
      await hent(({ signal, header }) =>
        api.POST("/api/avvik/{id}/lukk", { params: { header, path: { id: op.ref } }, body, signal }),
      );
    } else if (op.kind === "ovelse") {
      await hent(({ signal, header }) => api.POST("/api/brannvern/ovelser", { params: { header }, body, signal }));
    } else if (op.kind === "ny_oppgave") {
      await hent(({ signal, header }) => api.POST("/api/oppgaver", { params: { header }, body, signal }));
    } else if (op.kind === "utkall_svar") {
      await hent(({ signal, header }) =>
        api.POST("/api/utkall/{id}/svar", { params: { header, path: { id: op.ref } }, body, signal }),
      );
    } else if (op.kind === "fravaer") {
      await hent(({ signal, header }) => api.POST("/api/fravaer", { params: { header }, body, signal }));
    } else if (op.kind === "time") {
      await hent(({ signal, header }) => api.POST("/api/timer", { params: { header }, body, signal }));
    } else if (op.kind === "hendelse") {
      await hent(({ signal, header }) => api.POST("/api/hms/hendelser", { params: { header }, body, signal }));
    } else if (op.kind === "behov") {
      await hent(({ signal, header }) => api.POST("/api/behov", { params: { header }, body, signal }));
    } else if (op.kind === "kontroll") {
      const svar = await hent(({ signal, header }) => api.POST("/api/kontroller", { params: { header }, body, signal }));
      // Samme feil som allerede er åpen blir ikke et nytt avvik. Bildene skal da til avviket som finnes.
      for (const [i, a] of svar.answers.entries()) {
        const sendt = body.answers?.[i]?.deviation_id;
        if (sendt && a.deviation_id && a.deviation_id !== sendt) await lager.skrivMellomlager(`avviksid:${sendt}`, a.deviation_id);
      }
    } else if (op.kind === "runde_ferdig") {
      await hent(({ signal, header }) =>
        api.POST("/api/runder/{id}/ferdig", { params: { header, path: { id: op.ref } }, body, signal }),
      );
    } else if (op.kind === "enhet_hendelse") {
      await hent(({ signal, header }) =>
        api.POST("/api/objekter/{id}/hendelser", { params: { header, path: { id: op.ref } }, body, signal }),
      );
    } else if (op.kind === "ny_enhet") {
      await hent(({ signal, header }) =>
        api.POST("/api/steder/{id}/bygget/enheter", { params: { header, path: { id: op.ref } }, body, signal }),
      );
    } else if (op.kind === "bilde" && op.fil) {
      const id = body.mal === "avvik" ? ((await lager.lesNokkel<string>(`avviksid:${body.id}`)) ?? body.id) : body.id;
      await lastOppBilde(body, id, op.ref, op.fil);
    } else if (op.kind === "slett_turbilde") {
      await hent(async ({ signal, header }) => {
        const svar = await api.DELETE("/api/sesongdrift/bilder/{id}", { params: { header, path: { id: op.ref } }, signal });
        return { ...svar, data: svar.response.ok };
      });
    }
  } catch (e) {
    // Blir det ikke bedre av nye forsøk, hopper vi over, så køen ikke låser seg.
    if (erEndelig(e)) {
      console.warn(`Forkastet ${op.kind} ${op.ref}: ${e.message}`);
      await lager.leggTilAvvist(await beskriv(op, body), e.message);
      return;
    }
    throw e;
  }
}

/** Sender køen i rekkefølge. Kalles fra synk.ts sammen med turene. `etterBilde` kjøres etter hvert bilde, så
 * GPS-punktene ikke må vente på en lang rad med bilder når dekningen er dårlig. */
export async function sendOppgaveKo(etterBilde: () => Promise<void>) {
  let sendt = false;
  for (const op of await lager.oppgaveKo()) {
    await sendOp(op);
    await lager.fjernFraOppgaveKo(op.seq);
    if (op.kind === "bilde") await etterBilde();
    // Bilder fra turen endrer ingen av listene under.
    if (op.kind !== "slett_turbilde" && !(op.kind === "bilde" && JSON.parse(op.body).mal === "tur")) sendt = true;
  }
  if (sendt) {
    await hentOppgaver();
    await hentAvvik().catch(() => false);
    await hentMaskiner().catch(() => false);
  }
}
