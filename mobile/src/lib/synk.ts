// Sender køen til serveren i riktig rekkefølge: start → punkter → stedstatus/avslutt.
// Alle kall er idempotente på serveren, så det er trygt å sende på nytt etter brudd.
import * as lager from "./lager";
import { ApiFeil, IkkeKontakt, sesongdrift, type Stopp } from "./sesongdrift";

const BUNT = 500;

let pagar: Promise<boolean> | null = null;
let sisteForsok = 0;

/** Prøver å tømme køen. Gir true når alt er sendt. Kjører aldri to ganger samtidig. */
export function synkNa(): Promise<boolean> {
  sisteForsok = Date.now();
  pagar ??= tom().finally(() => (pagar = null));
  return pagar;
}

/** Brukes fra GPS-oppgaven: synk høyst hvert 30. sekund, så radioen ikke holdes våken. */
export function synkInnimellom() {
  if (Date.now() - sisteForsok > 30_000) void synkNa();
}

async function tom(): Promise<boolean> {
  try {
    for (;;) {
      await sendPunkter();
      const op = await lager.forsteIKo();
      if (!op) break;
      await sendOp(op);
      await lager.fjernFraKo(op.seq);
    }
    await lager.ryddOpp();
    return true;
  } catch (e) {
    if (e instanceof IkkeKontakt) return false;
    if (e instanceof ApiFeil && (e.status === 401 || e.status >= 500 || e.status === 429)) return false;
    console.warn("Synk feilet", e);
    return false;
  }
}

async function sendPunkter() {
  for (const tripId of await lager.turerMedUsendtePunkter()) {
    for (;;) {
      const punkter = await lager.usendtePunkter(tripId, BUNT);
      if (punkter.length === 0) break;
      const svar = await sesongdrift.sendPunkter(tripId, punkter);
      await lager.merkSendt(tripId, punkter);
      await oppdaterStopp(tripId, svar.stops);
    }
  }
}

async function sendOp(op: lager.KoRad) {
  const body = JSON.parse(op.body);
  try {
    if (op.kind === "start") {
      await sesongdrift.startTur(body);
      // Serveren kjenner rutens steder. Hent dem, i tilfelle mellomlageret var gammelt.
      const detalj = await sesongdrift.hentTur(op.trip_id);
      await oppdaterStopp(op.trip_id, detalj.stops);
    } else if (op.kind === "avslutt") {
      await sesongdrift.avsluttTur(op.trip_id, body.ended_at);
    } else if (op.kind === "status") {
      await sesongdrift.settStatus(op.trip_id, body.site_id, body.status);
    }
  } catch (e) {
    // 4xx (unntatt 401/429) blir ikke bedre av nye forsøk. Hopp over så køen ikke låser seg.
    if (e instanceof ApiFeil && e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 429) {
      console.warn(`Forkastet ${op.kind} for tur ${op.trip_id}: ${e.message}`);
      return;
    }
    throw e;
  }
}

/** Tar inn stedstatus fra serveren, men lar statuser som fortsatt venter i køen vinne. */
async function oppdaterStopp(tripId: string, fraServer: Stopp[]) {
  if (fraServer.length === 0) return;
  const tur = await lager.hentTur(tripId);
  if (!tur) return;
  const ventende = new Map<string, Stopp["status"]>();
  for (const op of await lager.koFor(tripId)) {
    if (op.kind !== "status") continue;
    const b = JSON.parse(op.body) as { site_id: string; status: "ferdig" | "hoppet_over" | null };
    ventende.set(b.site_id, b.status ?? "venter");
  }
  const stops = fraServer.map((s) => (ventende.has(s.site_id) ? { ...s, status: ventende.get(s.site_id)! } : s));
  await lager.settStopp(tripId, stops);
}
