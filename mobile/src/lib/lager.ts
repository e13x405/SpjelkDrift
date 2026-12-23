// Lokal lagring på telefonen (SQLite), slik at en tur virker helt uten dekning.
//
// - tur:   turer startet på denne telefonen. Aktiv tur = ended_at er NULL.
// - punkt: GPS-punkter. `sendt` = 1 når serveren har bekreftet dem.
// - ko:    start, avslutt, stedstatus, bytte av aktivitet og punkter på steder som venter på å bli sendt, i rekkefølge.
// - mellomlager: siste kjente steder og ruter, så en rute kan velges uten dekning.
import * as SQLite from "expo-sqlite";
import { AppState } from "react-native";
import type { Punkt, Rute, Sted, Stopp } from "./sesongdrift";

export type LokalTur = {
  id: string;
  started_at: string;
  ended_at: string | null;
  route_id: string | null;
  route_name: string | null;
  stops: Stopp[];
};

export type KoRad = { seq: number; trip_id: string; kind: "start" | "avslutt" | "status" | "aktivitet" | "nytt_sted" | "punkt" | "slett_punkt"; body: string };

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

function db() {
  dbPromise ??= (async () => {
    const d = await SQLite.openDatabaseAsync("spjelkdrift.db");
    await d.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS tur (
        id TEXT PRIMARY KEY, started_at TEXT NOT NULL, ended_at TEXT,
        route_id TEXT, route_name TEXT, stops TEXT NOT NULL DEFAULT '[]'
      );
      CREATE TABLE IF NOT EXISTS punkt (
        trip_id TEXT NOT NULL, t TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL,
        accuracy_m REAL, speed_mps REAL, heading REAL, sendt INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (trip_id, t)
      );
      CREATE INDEX IF NOT EXISTS punkt_usendt ON punkt (sendt, trip_id);
      CREATE TABLE IF NOT EXISTS ko (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, trip_id TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS mellomlager (nokkel TEXT PRIMARY KEY, verdi TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS oppgave_ko (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, ref TEXT NOT NULL, body TEXT NOT NULL, fil TEXT
      );
      -- Punkter fra en start som aldri ble ferdig, fordi appen forsvant midt i den. Ingen tur eier dem.
      DELETE FROM punkt WHERE trip_id NOT IN (SELECT id FROM tur);
    `);
    return d;
  })();
  return dbPromise;
}

// Enkel varsling, så skjermen oppdateres når GPS-oppgaven eller køen endrer noe.
const lyttere = new Set<() => void>();
export function vedEndring(fn: () => void) {
  lyttere.add(fn);
  return () => void lyttere.delete(fn);
}
let ventet = false;
/** I bakgrunnen er det ingen skjerm å oppdatere, og jobben kan få iPhone til å stoppe appen. Da venter det. */
export function varsle() {
  ventet = AppState.currentState === "background";
  if (!ventet) lyttere.forEach((fn) => fn());
}
AppState.addEventListener("change", (s) => {
  if (s === "active" && ventet) varsle();
});

type TurRad = Omit<LokalTur, "stops"> & { stops: string };
const tilTur = (r: TurRad): LokalTur => ({ ...r, stops: JSON.parse(r.stops) as Stopp[] });

export async function aktivTur(): Promise<LokalTur | null> {
  const r = await (await db()).getFirstAsync<TurRad>(
    "SELECT * FROM tur WHERE ended_at IS NULL ORDER BY started_at DESC LIMIT 1",
  );
  return r ? tilTur(r) : null;
}

export async function hentTur(id: string): Promise<LokalTur | null> {
  const r = await (await db()).getFirstAsync<TurRad>("SELECT * FROM tur WHERE id = ?", id);
  return r ? tilTur(r) : null;
}

export async function lagreTur(t: LokalTur) {
  await (await db()).runAsync(
    `INSERT INTO tur (id, started_at, ended_at, route_id, route_name, stops) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET ended_at = excluded.ended_at, route_id = excluded.route_id,
       route_name = excluded.route_name, stops = excluded.stops`,
    t.id, t.started_at, t.ended_at, t.route_id, t.route_name, JSON.stringify(t.stops),
  );
  varsle();
}

let stoppKo: Promise<unknown> = Promise.resolve();
/**
 * Endrer stedene på turen, én om gangen. Sjåføren kan trykke «Ferdig» mens svaret fra serveren tas inn, og uten køen
 * ville den ene skrevet over det den andre nettopp lagret. `endre` får turen slik den er nå.
 */
export function endreStopp(id: string, endre: (tur: LokalTur) => Stopp[] | Promise<Stopp[]>): Promise<void> {
  const neste = stoppKo.then(async () => {
    const tur = await hentTur(id);
    if (!tur) return;
    await (await db()).runAsync("UPDATE tur SET stops = ? WHERE id = ?", JSON.stringify(await endre(tur)), id);
    varsle();
  });
  stoppKo = neste.catch(() => {});
  return neste;
}

/** Avslutter turen på telefonen. Stedene røres ikke. */
export async function avsluttLokalt(id: string, ended_at: string) {
  await (await db()).runAsync("UPDATE tur SET ended_at = ? WHERE id = ?", ended_at, id);
  varsle();
}

/** Fjerner en tur som ble startet ved en feil, før noe er sendt. */
export async function forkastTur(id: string) {
  const d = await db();
  for (const tabell of ["ko", "punkt"]) await d.runAsync(`DELETE FROM ${tabell} WHERE trip_id = ?`, id);
  await d.runAsync("DELETE FROM tur WHERE id = ?", id);
  varsle();
}

export async function leggIKo(trip_id: string, kind: KoRad["kind"], body: unknown) {
  await (await db()).runAsync("INSERT INTO ko (trip_id, kind, body) VALUES (?, ?, ?)", trip_id, kind, JSON.stringify(body));
  varsle();
}

export async function forsteIKo(): Promise<KoRad | null> {
  return (await db()).getFirstAsync<KoRad>("SELECT * FROM ko ORDER BY seq LIMIT 1");
}

export async function koFor(tripId: string): Promise<KoRad[]> {
  return (await db()).getAllAsync<KoRad>("SELECT * FROM ko WHERE trip_id = ? ORDER BY seq", tripId);
}

/** Punkter på steder som er merket eller slettet, men ikke sendt ennå. */
export async function usendteStedPunkter(): Promise<KoRad[]> {
  return (await db()).getAllAsync<KoRad>("SELECT * FROM ko WHERE kind IN ('punkt', 'slett_punkt') ORDER BY seq");
}

export async function fjernFraKo(seq: number) {
  await (await db()).runAsync("DELETE FROM ko WHERE seq = ?", seq);
  varsle();
}

/** Turer som har usendte punkter og som serveren allerede kjenner (start er sendt). GPS-en går før turen er lagret. */
export async function turerMedUsendtePunkter(): Promise<string[]> {
  const rader = await (await db()).getAllAsync<{ trip_id: string }>(
    `SELECT DISTINCT trip_id FROM punkt WHERE sendt = 0
       AND trip_id IN (SELECT id FROM tur)
       AND trip_id NOT IN (SELECT trip_id FROM ko WHERE kind = 'start')`,
  );
  return rader.map((r) => r.trip_id);
}

export async function usendtePunkter(tripId: string, maks: number): Promise<Punkt[]> {
  return (await db()).getAllAsync<Punkt>(
    "SELECT t, lat, lon, accuracy_m, speed_mps, heading FROM punkt WHERE trip_id = ? AND sendt = 0 ORDER BY t LIMIT ?",
    tripId, maks,
  );
}

// De to under er én setning hver, ikke en transaksjon. Telefonen har én forbindelse til databasen, så to
// transaksjoner samtidig (et punkt lagres mens en bunt merkes som sendt) avbryter hverandre, og punktene går tapt.
export async function merkSendt(tripId: string, punkter: Punkt[]) {
  await (await db()).runAsync(
    "UPDATE punkt SET sendt = 1 WHERE trip_id = ? AND t IN (SELECT value FROM json_each(?))",
    tripId, JSON.stringify(punkter.map((p) => p.t)),
  );
  varsle();
}

export async function lagrePunkter(tripId: string, punkter: Punkt[]) {
  if (punkter.length === 0) return;
  await (await db()).runAsync(
    `INSERT OR IGNORE INTO punkt (trip_id, t, lat, lon, accuracy_m, speed_mps, heading)
     SELECT ?, json_extract(value, '$.t'), json_extract(value, '$.lat'), json_extract(value, '$.lon'),
            json_extract(value, '$.accuracy_m'), json_extract(value, '$.speed_mps'), json_extract(value, '$.heading')
       FROM json_each(?)`,
    tripId, JSON.stringify(punkter),
  );
  varsle();
}

/** Når turen sist fikk et punkt (ms), eller null. */
export async function sistePunktTid(tripId: string): Promise<number | null> {
  const r = await (await db()).getFirstAsync<{ t: string | null }>("SELECT max(t) AS t FROM punkt WHERE trip_id = ?", tripId);
  return r?.t ? Date.parse(r.t) : null;
}

/** Så langt må bilen flytte seg (m) for at den har kjørt. Mer enn det GPS-en bommer med når den står. */
const KJORT_M = 40;
/** Når bilen kom dit den står nå (ms), eller null når den ikke har flyttet seg på turen. */
export async function sistKjort(tripId: string): Promise<number | null> {
  const d = await db();
  const na = await d.getFirstAsync<{ lat: number; lon: number }>(
    "SELECT lat, lon FROM punkt WHERE trip_id = ? AND coalesce(accuracy_m, 0) <= 20 ORDER BY t DESC LIMIT 1",
    tripId,
  );
  if (!na) return null;
  const kx = 111_320 * Math.cos((na.lat * Math.PI) / 180);
  const r = await d.getFirstAsync<{ t: string | null }>(
    `SELECT max(t) AS t FROM punkt WHERE trip_id = ? AND coalesce(accuracy_m, 0) <= 20
       AND (lat - ?) * (lat - ?) * ? + (lon - ?) * (lon - ?) * ? > ?`,
    tripId, na.lat, na.lat, 111_320 ** 2, na.lon, na.lon, kx ** 2, KJORT_M ** 2,
  );
  return r?.t ? Date.parse(r.t) : null;
}

/** Sporet for kartet. Tynnes ut så lange turer ikke gjør kartet tregt. */
export async function spor(tripId: string, maks = 1500): Promise<{ latitude: number; longitude: number }[]> {
  const d = await db();
  const antall = (await d.getFirstAsync<{ n: number }>("SELECT count(*) AS n FROM punkt WHERE trip_id = ?", tripId))?.n ?? 0;
  const steg = Math.max(1, Math.ceil(antall / maks));
  return d.getAllAsync<{ latitude: number; longitude: number }>(
    `SELECT lat AS latitude, lon AS longitude FROM (
       SELECT lat, lon, t, row_number() OVER (ORDER BY t) AS nr FROM punkt WHERE trip_id = ?
     ) WHERE (nr - 1) % ? = 0 OR nr = ? ORDER BY t`,
    tripId, steg, antall,
  );
}

/** Alle gode punkter etter `fra` (ms), til å regne ut hva som er kjørt på et område. */
export async function sporSiden(tripId: string, fra: number, maksUnoyaktighet: number): Promise<{ lat: number; lon: number }[]> {
  return (await db()).getAllAsync<{ lat: number; lon: number }>(
    "SELECT lat, lon FROM punkt WHERE trip_id = ? AND t >= ? AND coalesce(accuracy_m, 0) <= ? ORDER BY t",
    tripId, new Date(fra).toISOString(), maksUnoyaktighet,
  );
}

export async function antallVentende(): Promise<number> {
  const d = await db();
  const p = (await d.getFirstAsync<{ n: number }>("SELECT count(*) AS n FROM punkt WHERE sendt = 0"))?.n ?? 0;
  const k = (await d.getFirstAsync<{ n: number }>("SELECT count(*) AS n FROM ko"))?.n ?? 0;
  const o = (await d.getFirstAsync<{ n: number }>("SELECT count(*) AS n FROM oppgave_ko"))?.n ?? 0;
  return p + k + o;
}

/** Rydder opp i avsluttede turer som er ferdig sendt. Rå GPS blir ikke liggende på telefonen. */
export async function ryddOpp() {
  const d = await db();
  await d.execAsync(`
    DELETE FROM punkt WHERE sendt = 1 AND trip_id IN (SELECT id FROM tur WHERE ended_at IS NOT NULL);
    DELETE FROM tur WHERE ended_at IS NOT NULL
      AND id NOT IN (SELECT trip_id FROM punkt) AND id NOT IN (SELECT trip_id FROM ko);
  `);
}

export async function lesMellomlager(): Promise<{ steder: Sted[]; ruter: Rute[] }> {
  const rader = await (await db()).getAllAsync<{ nokkel: string; verdi: string }>("SELECT * FROM mellomlager");
  const m = Object.fromEntries(rader.map((r) => [r.nokkel, JSON.parse(r.verdi)]));
  return { steder: m.steder ?? [], ruter: m.ruter ?? [] };
}

export async function lesNokkel<T>(nokkel: string): Promise<T | null> {
  const r = await (await db()).getFirstAsync<{ verdi: string }>("SELECT verdi FROM mellomlager WHERE nokkel = ?", nokkel);
  return r ? (JSON.parse(r.verdi) as T) : null;
}

export async function slettNokkel(nokkel: string) {
  await (await db()).runAsync("DELETE FROM mellomlager WHERE nokkel = ?", nokkel);
}

// Kø for oppgaver og avvik: start, ferdig, avvik og bilder, sendt i rekkefølge når det er dekning.
export type OppgaveKoRad = { seq: number; kind: "start" | "ferdig" | "avvik" | "lukk_avvik" | "hendelse" | "behov" | "ovelse" | "avlesning" | "service" | "ny_oppgave" | "time" | "utkall_svar" | "fravaer" | "bilde" | "slett_turbilde" | "kontroll" | "runde_ferdig" | "enhet_hendelse" | "ny_enhet"; ref: string; body: string; fil: string | null };

export async function leggIOppgaveKo(kind: OppgaveKoRad["kind"], ref: string, body: unknown, fil: string | null = null) {
  await (await db()).runAsync("INSERT INTO oppgave_ko (kind, ref, body, fil) VALUES (?, ?, ?, ?)", kind, ref, JSON.stringify(body), fil);
  varsle();
}

export async function oppgaveKo(): Promise<OppgaveKoRad[]> {
  return (await db()).getAllAsync<OppgaveKoRad>("SELECT * FROM oppgave_ko ORDER BY seq");
}

/** Tar et bilde ut av køen igjen, før det er sendt. Gir filen, så den kan slettes. */
export async function angreBilde(bildeId: string): Promise<string | null> {
  const d = await db();
  const r = await d.getFirstAsync<{ fil: string | null }>("SELECT fil FROM oppgave_ko WHERE kind = 'bilde' AND ref = ?", bildeId);
  await d.runAsync("DELETE FROM oppgave_ko WHERE kind = 'bilde' AND ref = ?", bildeId);
  varsle();
  return r?.fil ?? null;
}

export async function fjernFraOppgaveKo(seq: number) {
  await (await db()).runAsync("DELETE FROM oppgave_ko WHERE seq = ?", seq);
  varsle();
}

export async function skrivMellomlager(nokkel: string, verdi: unknown) {
  await (await db()).runAsync(
    "INSERT INTO mellomlager (nokkel, verdi) VALUES (?, ?) ON CONFLICT (nokkel) DO UPDATE SET verdi = excluded.verdi",
    nokkel, JSON.stringify(verdi),
  );
}

/** Noe telefonen sendte som serveren avviste (f.eks. timer fram i tid). Vises på startskjermen. */
export type Avvist = { tid: string; hva: string; melding: string };
const AVVISTE = "avviste";

export async function leggTilAvvist(hva: string, melding: string) {
  const liste = (await lesNokkel<Avvist[]>(AVVISTE)) ?? [];
  await skrivMellomlager(AVVISTE, [{ tid: new Date().toISOString(), hva, melding }, ...liste].slice(0, 20));
}

export async function avviste(): Promise<Avvist[]> {
  return (await lesNokkel<Avvist[]>(AVVISTE)) ?? [];
}

export async function glemAvviste() {
  await slettNokkel(AVVISTE);
}

/** Ved utlogging: ingen tur eller GPS-data skal ligge igjen for neste bruker. */
export async function tomAlt() {
  await (await db()).execAsync("DELETE FROM punkt; DELETE FROM ko; DELETE FROM tur; DELETE FROM mellomlager; DELETE FROM oppgave_ko;");
  varsle();
}
