// Når telefonen fram til serveren? Telefonen kan si at den har nett uten at noe kommer gjennom (én strek i en
// dal), så svaret kommer fra de siste kallene og ikke bare fra nettstatusen.
// iPhone lar ikke apper lese signalstyrken. Hvor raskt serveren svarer, er det nærmeste vi kommer.
export type Dekning = "ok" | "svak" | "ingen_dekning" | "ingen_kontakt";
export type Kontakt = "god" | "svak" | "borte";

/** Ett mislykket eller tregt kall kan være en tilfeldighet. */
const PA_RAD = 2;
/** Vanlige kall tar godt under ett sekund. */
const TREGT_MS = 3_000;

let feil = 0;
let trege = 0;
const lyttere = new Set<(k: Kontakt) => void>();

export const kontaktNa = (): Kontakt => (feil >= PA_RAD ? "borte" : trege >= PA_RAD ? "svak" : "god");

/** Kalles etter hvert kall, med tiden det tok når serveren svarte (også med en feil), ellers null. */
export function meldKontakt(ms: number | null) {
  const forrige = kontaktNa();
  if (ms == null) feil++;
  else {
    feil = 0;
    trege = ms > TREGT_MS ? trege + 1 : 0;
  }
  if (kontaktNa() !== forrige) lyttere.forEach((f) => f(kontaktNa()));
}

export function vedKontakt(f: (k: Kontakt) => void) {
  lyttere.add(f);
  return () => void lyttere.delete(f);
}

export const dekningAv = (nett: boolean, kontakt: Kontakt): Dekning =>
  !nett ? "ingen_dekning" : kontakt === "borte" ? "ingen_kontakt" : kontakt === "svak" ? "svak" : "ok";

export const DEKNINGSTEKST: Record<Dekning, string> = {
  ok: "Dekning",
  svak: "Svak dekning",
  ingen_dekning: "Ingen dekning",
  ingen_kontakt: "Får ikke sendt",
};
