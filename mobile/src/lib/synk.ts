// Sender køen til serveren i riktig rekkefølge: start → punkter → stedstatus/avslutt, så oppgaver og avvik.
// Alle kall er idempotente på serveren, så det er trygt å sende på nytt etter brudd.
import { sendOppgaveKo } from "./kjerne";
import * as lager from "./lager";
import { meld } from "./melding";
import { ApiFeil, erEndelig, IkkeKontakt, sesongdrift, type Grunn, type Markering, type Stopp } from "./sesongdrift";

const BUNT = 500;

let pagar: Promise<boolean> | null = null;
let igjen = false;
let sisteForsok = 0;

/** Så lenge en ny tur ligger på telefonen før den sendes, så et feiltrykk kan angres uten spor. Litt lenger enn beskjeden vises. */
const ANGRE_MS = 8_000;
let holdt: { id: string; til: number } | null = null;
/** Venter med å sende turen til sjåføren har hatt tid til å angre. Lukkes appen, sendes den som vanlig. */
export function holdTur(id: string) {
  holdt = { id, til: Date.now() + ANGRE_MS };
  setTimeout(() => void synkNa(), ANGRE_MS + 100);
}
export const kanAngre = (id: string) => holdt?.id === id && Date.now() < holdt.til;

/**
 * Prøver å tømme køen. Gir true når alt er sendt. Kjører aldri to ganger samtidig: kommer det noe nytt mens den holder
 * på (f.eks. «Avslutt» mens et bilde sendes), tar den en runde til, så det ikke blir liggende på telefonen.
 */
export function synkNa(): Promise<boolean> {
  sisteForsok = Date.now();
  igjen = true;
  pagar ??= (async () => {
    let alt = true;
    while (igjen && alt) {
      igjen = false;
      alt = await tom();
    }
    return alt;
  })().finally(() => (pagar = null));
  return pagar;
}

/** Kalles når turen på telefonen er avsluttet et annet sted: av lederen, eller fordi en ny er startet på en annen telefon. */
let avsluttetAvAndre: () => Promise<void> = async () => {};
export function vedAvsluttetAvAndre(fn: () => Promise<void>) {
  avsluttetAvAndre = fn;
}

/** Brukes fra GPS-oppgaven: synk høyst hvert 30. sekund, så radioen ikke holdes våken. */
export async function synkInnimellom(): Promise<void> {
  if (Date.now() - sisteForsok > 30_000) await synkNa();
}

async function tom(): Promise<boolean> {
  try {
    for (;;) {
      await sendPunkter();
      const op = await lager.forsteIKo();
      // Alt etter starten venter også, for serveren må kjenne turen først.
      if (!op || (op.kind === "start" && kanAngre(op.trip_id))) break;
      await sendOp(op);
      await lager.fjernFraKo(op.seq);
    }
    await lager.ryddOpp();
    await sendOppgaveKo(sendPunkter);
    return true;
  } catch (e) {
    if (e instanceof IkkeKontakt) return false;
    if (e instanceof ApiFeil && e.status === 425) {
      meld({ tekst: "Klokka på telefonen går feil", undertekst: "Sett den til automatisk i Innstillinger, så sendes turen", tone: "venter", plass: "topp" });
      return false;
    }
    if (e instanceof ApiFeil && !erEndelig(e)) return false;
    console.warn("Synk feilet", e);
    return false;
  }
}

async function sendPunkter() {
  for (const tripId of await lager.turerMedUsendtePunkter()) {
    for (;;) {
      const punkter = await lager.usendtePunkter(tripId, BUNT);
      if (punkter.length === 0) break;
      try {
        const svar = await sesongdrift.sendPunkter(tripId, punkter);
        await lager.merkSendt(tripId, punkter);
        await oppdaterStopp(tripId, svar.stops);
        if (svar.ended_at) await avsluttHer(tripId, svar.ended_at);
      } catch (e) {
        // Serveren kjenner ikke turen (f.eks. start ble avvist). Nye forsøk hjelper ikke, og køen skal ikke låses.
        if (erEndelig(e)) {
          console.warn(`Forkastet punkter for tur ${tripId}: ${e.message}`);
          await lager.merkSendt(tripId, punkter);
          await lager.leggTilAvvist("GPS-punkter", e.message);
          continue;
        }
        throw e;
      }
    }
  }
}

/** Turen er avsluttet på serveren. Går den fortsatt her, stoppes GPS-en, for det den ser nå, hører ikke til turen. */
async function avsluttHer(tripId: string, ended_at: string) {
  if ((await lager.aktivTur())?.id !== tripId) return;
  await lager.avsluttLokalt(tripId, ended_at);
  await avsluttetAvAndre();
  meld({ tekst: "Turen er avsluttet", undertekst: "Den ble avsluttet et annet sted. Start en ny hvis du fortsatt kjører.", tone: "venter", plass: "topp" });
}

async function sendOp(op: lager.KoRad) {
  const body = JSON.parse(op.body);
  try {
    if (op.kind === "start") {
      // Serveren svarer med rutens steder, i tilfelle mellomlageret på telefonen var gammelt.
      const tur = await sesongdrift.startTur(body);
      await oppdaterStopp(op.trip_id, tur.stops);
    } else if (op.kind === "avslutt") {
      await sesongdrift.avsluttTur(op.trip_id, body.ended_at);
    } else if (op.kind === "nytt_sted") {
      await sesongdrift.nyttSted(op.trip_id, body);
    } else if (op.kind === "punkt") {
      const { site_id, ...punkt } = body;
      await sesongdrift.nyttPunkt(site_id, punkt);
    } else if (op.kind === "slett_punkt") {
      await sesongdrift.slettPunkt(body.site_id, body.id);
    } else if (op.kind === "status") {
      await sesongdrift.settStatus(op.trip_id, body.site_id, body.status, body.at, body.reason);
    } else if (op.kind === "aktivitet") {
      await sesongdrift.settAktivitet(op.trip_id, body.activity, body.at);
    }
  } catch (e) {
    // Blir det ikke bedre av nye forsøk, hopper vi over, så køen ikke låser seg.
    if (erEndelig(e)) {
      console.warn(`Forkastet ${op.kind} for tur ${op.trip_id}: ${e.message}`);
      const hva =
        op.kind === "start"
          ? "Start av tur"
          : op.kind === "avslutt"
            ? "Avslutning av tur"
            : op.kind === "aktivitet"
              ? "Bytte av aktivitet"
              : op.kind === "nytt_sted"
                ? `Det nye stedet «${body.name}»`
                : op.kind === "punkt" || op.kind === "slett_punkt"
                  ? "Merking på et sted"
                  : "Status på et stopp";
      await lager.leggTilAvvist(hva, e.message);
      return;
    }
    throw e;
  }
}

/** Henter det kolleger på samme rute har gjort, også når bilen står stille og ingen punkter sendes. */
export async function hentStopp(tripId: string) {
  if (!(await synkNa())) return;
  try {
    const tur = await sesongdrift.aktivTur();
    if (tur?.id === tripId) await oppdaterStopp(tripId, tur.stops);
  } catch {
    // Uten dekning: vi prøver igjen senere.
  }
}

/** Tar inn stedstatus fra serveren, men lar statuser som fortsatt venter i køen vinne. */
function oppdaterStopp(tripId: string, fraServer: Stopp[]) {
  if (fraServer.length === 0) return;
  return lager.endreStopp(tripId, async (tur) => {
    const ventende = new Map<string, Pick<Stopp, "status" | "skip_reason">>();
    // Nye steder som ikke er sendt ennå, kjenner serveren ikke; de skal bli stående på turen.
    const usendte = new Set<string>();
    for (const op of await lager.koFor(tripId)) {
      if (op.kind === "nytt_sted") usendte.add((JSON.parse(op.body) as { id: string }).id);
      if (op.kind !== "status") continue;
      const b = JSON.parse(op.body) as { site_id: string; status: Markering | null; reason?: Grunn };
      ventende.set(b.site_id, { status: b.status ?? "venter", skip_reason: b.reason ?? null });
    }
    const stops = fraServer.map((s) => (ventende.has(s.site_id) ? { ...s, ...ventende.get(s.site_id)! } : s));
    const kjent = new Set(stops.map((s) => s.site_id));
    // Det samme gjelder steder sjåføren har hentet inn selv og ikke har gjort noe med ennå.
    return [...stops, ...tur.stops.filter((s) => (s.valgt || usendte.has(s.site_id)) && !kjent.has(s.site_id))];
  });
}
