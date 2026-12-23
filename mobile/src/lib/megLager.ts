// Hvem som er logget inn og bedriftens data, delt mellom alle skjermene. Uten dette hadde hver skjerm sin
// egen kopi, så en app slått av på web ikke forsvant fra fanene før appen ble lukket helt.
import type { Schemas } from "@spjelkdrift/api";

type Tilstand = {
  me: Schemas["MeResponse"] | null;
  org: Schemas["OrgResponse"] | null;
  /** Hvem som har profilbilde: bruker-id til versjonen av bildet. */
  bilder: Record<string, string>;
};

let tilstand: Tilstand = { me: null, org: null, bilder: {} };
const lyttere = new Set<() => void>();

export const lesTilstand = () => tilstand;

export function abonner(f: () => void) {
  lyttere.add(f);
  return () => void lyttere.delete(f);
}

export function settTilstand(del: Partial<Tilstand>) {
  tilstand = { ...tilstand, ...del };
  lyttere.forEach((f) => f());
}

/** Ved utlogging, så neste bruker ikke ser forrige brukers bedrift. */
export const glemMeg = () => settTilstand({ me: null, org: null, bilder: {} });
