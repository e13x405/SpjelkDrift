// Hvilke GPS-målinger som skal lagres som punkt på turen. Ren funksjon uten native moduler.
//
// Vi får en måling hvert sekund eller så, også når bilen står. Bare noen få lagres:
// - bilen flytter seg: et punkt for hver 10. meter, og hver 4. meter i lav fart, så svingene på en plass blir med,
// - bilen står: et punkt i minuttet («livstegn»), så driftslederen ser forskjell på
//   «står stille» og «vi har ikke hørt fra telefonen».

export type Maaling = { t: number; lat: number; lon: number; noyaktighet: number; fart: number | null };

/** Målinger med dårligere nøyaktighet enn dette blir ikke lagret. */
const MAKS_UNOYAKTIGHET_M = 50;
const MIN_FLYTT_M = 10;
/** Under denne farten (m/s, ca. 22 km/t) svinger bilen ofte. Er GPS-en god, lagres punktene tettere. */
const SAKTE_FART = 6;
const MIN_FLYTT_SAKTE_M = 4;
const GOD_NOYAKTIGHET_M = 10;
/** Under denne farten (m/s) står bilen stille, og utslag innenfor nøyaktigheten er GPS-støy. */
const STILLE_FART = 0.8;
/** Raskere enn dette (m/s, ca. 250 km/t) er et hopp i GPS-en. */
const MAKS_FART = 70;
export const LIVSTEGN_MS = 60_000;

export function meter(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r;
  const dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

/** «flyttet» og «livstegn» lagres, null forkastes. `sist` er forrige lagrede punkt. */
export function vurder(sist: Maaling | null, ny: Maaling): "flyttet" | "livstegn" | null {
  if (ny.noyaktighet > MAKS_UNOYAKTIGHET_M) return null;
  if (!sist) return "flyttet";
  const dt = ny.t - sist.t;
  if (dt <= 0) return null;
  const d = meter(sist, ny);
  // Etter et opphold kan bilen ha kommet langt, så hopp vurderes bare mellom tette målinger.
  if (dt < 10_000 && d / (dt / 1000) > MAKS_FART) return null;
  const fart = ny.fart ?? 0;
  const terskel =
    fart < STILLE_FART
      ? Math.max(MIN_FLYTT_M, ny.noyaktighet)
      : fart < SAKTE_FART && ny.noyaktighet <= GOD_NOYAKTIGHET_M
        ? MIN_FLYTT_SAKTE_M
        : MIN_FLYTT_M;
  if (d >= terskel) return "flyttet";
  return dt >= LIVSTEGN_MS ? "livstegn" : null;
}
