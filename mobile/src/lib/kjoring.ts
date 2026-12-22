// Det turskjermen trenger å vite om kjøringen: hvor lenge bilen har vært på hvert sted, når den har kjørt
// videre uten at stedet er markert, og hvor kartet skal stå. Rene funksjoner uten native moduler.
import { meter } from "./sporfilter";

type Punkt = { lat: number; lon: number };
type Sted = Punkt & { site_id: string };

/** Så nært regnes bilen for å være framme på stedet. */
export const FRAMME_M = 80;
/** Så langt unna har bilen kjørt videre. Litt mer enn FRAMME_M, så GPS-støy ikke teller. */
const VIDERE_M = 130;
/** Kortere opphold enn dette er forbikjøring. */
const MIN_OPPHOLD_MS = 60_000;
/** Lengste tid mellom to målinger som teller. Målinger når bilen står, forkastes, så det kan gå litt tid. */
const MAKS_STEG_MS = 5 * 60_000;

export type Opphold = Map<string, { ms: number; sist: number }>;

/** Stedet bilen står på: det nærmeste innen 80 m. */
export function stedetHer<T extends Sted>(pos: Punkt, steder: T[]): T | undefined {
  return steder
    .map((s) => ({ s, m: meter(pos, s) }))
    .filter((x) => x.m <= FRAMME_M)
    .sort((a, b) => a.m - b.m)[0]?.s;
}

/**
 * Teller tiden på stedet bilen står på, og gir stedene den nettopp har kjørt fra uten at de er ferdige.
 * `at` er sist bilen var der, så tiden på stedet blir riktig selv om sjåføren svarer senere.
 */
export function forlatt<T extends Sted>(opphold: Opphold, pos: Punkt & { t: number }, gjenstar: T[]): { sted: T; at: number }[] {
  const her = stedetHer(pos, gjenstar);
  const ut: { sted: T; at: number }[] = [];
  for (const sted of gjenstar) {
    const o = opphold.get(sted.site_id);
    if (sted === her) {
      const steg = o ? Math.min(Math.max(pos.t - o.sist, 0), MAKS_STEG_MS) : 0;
      opphold.set(sted.site_id, { ms: (o?.ms ?? 0) + steg, sist: pos.t });
    } else if (o && meter(pos, sted) > VIDERE_M) {
      opphold.delete(sted.site_id);
      if (o.ms >= MIN_OPPHOLD_MS) ut.push({ sted, at: o.sist });
    }
  }
  return ut;
}

/** Retningen fra a til b i grader, 0 = nord. */
export function peiling(a: Punkt, b: Punkt): number {
  const r = Math.PI / 180;
  const dLon = (b.lon - a.lon) * r;
  const y = Math.sin(dLon) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Punktet `m` meter fra `p` i retningen `grader` (negativ = bakover). */
export function framfor(p: Punkt, grader: number, m: number): Punkt {
  const r = Math.PI / 180;
  return {
    lat: p.lat + (m * Math.cos(grader * r)) / 111_320,
    lon: p.lon + (m * Math.sin(grader * r)) / (111_320 * Math.cos(p.lat * r)),
  };
}

/**
 * Kameraet som følger bilen. Den står lavt i den synlige delen av kartet, mellom det som ligger øverst og
 * arket nederst, så sjåføren ser mest av veien framover. Kartet viser mer jo fortere det går.
 */
export function kamera(pos: Punkt, retning: number, fart: number, skjerm: { hoyde: number; topp: number; ark: number }) {
  const synligM = 450 + Math.min(Math.max(fart, 0), 20) * 45;
  const bunn = skjerm.hoyde - skjerm.ark;
  const y = skjerm.topp + (bunn - skjerm.topp) * 0.7;
  const midt = framfor(pos, retning, ((y - skjerm.hoyde / 2) * synligM) / skjerm.hoyde);
  return {
    center: { latitude: midt.lat, longitude: midt.lon },
    heading: retning,
    // Apples kart bruker høyde (synsfelt 30 grader) og ser bort fra zoom. Android bruker zoom.
    altitude: synligM / (2 * Math.tan(Math.PI / 12)),
    zoom: Math.log2((156_543 * Math.cos((pos.lat * Math.PI) / 180) * skjerm.hoyde) / synligM),
  };
}
