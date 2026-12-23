// Jevn bevegelse mellom GPS-punktene. GPS-en gir ett punkt i sekundet, og her regnes det ut hvor bilen og kartet
// skal stå i hvert bilde imellom. Rene funksjoner uten native moduler. Brukes av useKartglid.ts.
import { meter } from "./sporfilter";

export type Bil = { lat: number; lon: number; retning: number | null; fart: number };
export type Kamera = { center: { latitude: number; longitude: number }; heading: number; altitude?: number; zoom?: number };

/** Litt lenger enn tiden mellom punktene, så bilen fortsatt er i bevegelse når det neste kommer. */
const MARGIN = 1.15;
const MIN_GLI_MS = 500;
const MAKS_GLI_MS = 2_000;
/** Lengre pauser enn dette sier ikke noe om hvor ofte punktene kommer. */
const MAKS_MELLOMROM_MS = 3_000;
/** Lengre hopp (f.eks. etter en stund uten dekning): flytt rett dit. */
const MAKS_HOPP_M = 300;

const mellom = (a: number, b: number, k: number) => a + (b - a) * k;

/** Dreier korteste vei, så 350 til 10 grader går over nord. */
export function mellomGrader(a: number, b: number, k: number) {
  const d = ((((b - a) % 360) + 540) % 360) - 180;
  return (((a + d * k) % 360) + 360) % 360;
}

/** Kameraet et stykke på vei fra `a` til `b`. Høyden endres like mye i forhold til seg selv hele veien. */
export function mellomKamera(a: Kamera, b: Kamera, k: number): Kamera {
  return {
    center: { latitude: mellom(a.center.latitude, b.center.latitude, k), longitude: mellom(a.center.longitude, b.center.longitude, k) },
    heading: mellomGrader(a.heading, b.heading, k),
    altitude: a.altitude && b.altitude ? a.altitude * (b.altitude / a.altitude) ** k : b.altitude,
    zoom: a.zoom && b.zoom ? mellom(a.zoom, b.zoom, k) : b.zoom,
  };
}

/** Rolig start og stopp, til overganger som skjer én gang. */
export const mykt = (k: number) => k * k * (3 - 2 * k);

type Strekk<T> = { fra: T; til: T; start: number; ms: number };
const andel = (s: Strekk<unknown>, t: number) => Math.min(Math.max((t - s.start) / s.ms, 0), 1);

/** Bilen slik den vises. `nytt` tar imot målinger, `ved` gir hvor bilen er akkurat nå. Tid i ms. */
export class Bilglid {
  private sted: Strekk<{ lat: number; lon: number; fart: number }>;
  private dreining: Strekk<number> | null;
  private sist: number;
  private mellomrom = 1_000;

  constructor(bil: Bil, t: number) {
    this.sted = { fra: bil, til: bil, start: t, ms: 1 };
    this.dreining = bil.retning == null ? null : { fra: bil.retning, til: bil.retning, start: t, ms: 1 };
    this.sist = t;
  }

  nytt(bil: Bil, t: number) {
    const naa = this.ved(t);
    const flyttet = bil.lat !== this.sted.til.lat || bil.lon !== this.sted.til.lon;
    if (flyttet) {
      const gikk = t - this.sist;
      this.sist = t;
      if (gikk < MAKS_MELLOMROM_MS) this.mellomrom = mellom(this.mellomrom, gikk, 0.2);
    }
    const ms = Math.min(Math.max(this.mellomrom * MARGIN, MIN_GLI_MS), MAKS_GLI_MS);
    if (flyttet || bil.fart !== this.sted.til.fart) {
      this.sted = { fra: meter(naa, bil) > MAKS_HOPP_M ? bil : naa, til: bil, start: t, ms };
    }
    if (bil.retning != null && bil.retning !== this.dreining?.til) {
      // Dreier bare kompasset, er det bilen som snur seg på stedet.
      this.dreining = { fra: naa.retning ?? bil.retning, til: bil.retning, start: t, ms: flyttet ? ms : MIN_GLI_MS };
    }
  }

  ved(t: number): Bil {
    const { fra, til } = this.sted;
    const k = andel(this.sted, t);
    return {
      lat: mellom(fra.lat, til.lat, k),
      lon: mellom(fra.lon, til.lon, k),
      fart: mellom(fra.fart, til.fart, k),
      retning: this.dreining && mellomGrader(this.dreining.fra, this.dreining.til, andel(this.dreining, t)),
    };
  }

  iRo(t: number) {
    return andel(this.sted, t) === 1 && (!this.dreining || andel(this.dreining, t) === 1);
  }
}
