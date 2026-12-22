// Når telefonen fram til serveren? Telefonen kan si at den har nett uten at noe kommer gjennom (én strek i en
// dal), så svaret kommer fra de siste kallene og ikke bare fra nettstatusen.
export type Dekning = "ok" | "ingen_dekning" | "ingen_kontakt";

/** Ett mislykket kall kan være en tilfeldighet. */
const FEIL_PA_RAD = 2;

let feil = 0;
const lyttere = new Set<(ok: boolean) => void>();

export const harKontakt = () => feil < FEIL_PA_RAD;

/** Kalles etter hvert kall: `ok` når serveren svarte, også når svaret var en feil. */
export function meldKontakt(ok: boolean) {
  const hadde = harKontakt();
  feil = ok ? 0 : feil + 1;
  if (harKontakt() !== hadde) lyttere.forEach((f) => f(harKontakt()));
}

export function vedKontakt(f: (ok: boolean) => void) {
  lyttere.add(f);
  return () => void lyttere.delete(f);
}

export const dekningAv = (nett: boolean, kontakt: boolean): Dekning => (!nett ? "ingen_dekning" : kontakt ? "ok" : "ingen_kontakt");

export const DEKNINGSTEKST: Record<Dekning, string> = {
  ok: "Dekning",
  ingen_dekning: "Ingen dekning",
  ingen_kontakt: "Får ikke sendt",
};
