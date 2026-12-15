// Posisjon og retning til kartet på tur-skjermen. Egen, hyppig strøm (hvert sekund) bare mens skjermen er
// åpen, filtrert for hopp, så prikken går jevnt. Påvirker ikke punktene som lagres for turen (de kommer fra
// gps.ts med sine egne filtre).
import * as Location from "expo-location";
import { useEffect, useRef, useState } from "react";
import { vedPosisjon } from "./gps";

export type KartPosisjon = { lat: number; lon: number; noyaktighet: number; fart: number | null; t: number };

export function meter(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r;
  const dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

/** Fart over dette mellom to punkter (m/s, ca. 250 km/t) er et hopp i GPS-en, ikke kjøring. */
const MAKS_FART = 70;
/** Under denne farten (m/s) står bilen stille, og små utslag innenfor nøyaktigheten flytter ikke prikken. */
const STILLE_FART = 0.8;
/** Over denne farten (m/s) er retningen fra GPS-en til å stole på. Under den brukes kompasset. */
const GPS_RETNING_FART = 2;
/** Har vi forkastet punkter så lenge, godtar vi det neste uansett, så prikken aldri blir hengende. */
const MAKS_PAUSE_MS = 10_000;

/** Skal prikken flytte seg til det nye punktet? */
export function godta(forrige: KartPosisjon | null, ny: KartPosisjon): boolean {
  if (!forrige) return true;
  if (ny.t <= forrige.t) return false;
  const d = meter(forrige, ny);
  if ((ny.fart ?? 0) < STILLE_FART && d < Math.max(ny.noyaktighet, 8)) return false;
  if (ny.t - forrige.t > MAKS_PAUSE_MS) return true;
  // Et mye dårligere punkt enn det forrige er ofte et hopp (f.eks. mellom høye hus).
  if (ny.noyaktighet > 40 && ny.noyaktighet > forrige.noyaktighet * 2) return false;
  if (d / ((ny.t - forrige.t) / 1000) > MAKS_FART) return false;
  return true;
}

const forskjell = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

export function useKartPosisjon() {
  const [pos, setPos] = useState<KartPosisjon | null>(null);
  const [retning, setRetning] = useState<number | null>(null);
  const forrige = useRef<KartPosisjon | null>(null);
  const kompass = useRef<number | null>(null);
  const fraGps = useRef(false);

  useEffect(() => {
    let aktiv = true;
    const av: (() => void)[] = [];
    const ta = (p: Location.LocationObject) => {
      const ny: KartPosisjon = {
        lat: p.coords.latitude,
        lon: p.coords.longitude,
        noyaktighet: p.coords.accuracy ?? 999,
        fart: p.coords.speed ?? null,
        t: p.timestamp,
      };
      if (!godta(forrige.current, ny)) return;
      forrige.current = ny;
      setPos(ny);
      const h = p.coords.heading;
      if ((ny.fart ?? 0) >= GPS_RETNING_FART && h != null && h >= 0) {
        fraGps.current = true;
        setRetning(h);
      } else {
        fraGps.current = false;
        if (kompass.current != null) setRetning(kompass.current);
      }
    };
    const legg = (s: { remove: () => void }) => (aktiv ? av.push(() => s.remove()) : s.remove());

    // Turens egen strøm først, så prikken vises med en gang også om den hyppige strømmen ikke starter.
    av.push(vedPosisjon(ta));
    Location.watchPositionAsync({ accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1_000, distanceInterval: 0 }, ta)
      .then(legg)
      .catch(() => {});
    Location.watchHeadingAsync((h) => {
      const v = h.trueHeading >= 0 ? h.trueHeading : h.magHeading;
      if (v < 0) return;
      if (kompass.current != null && forskjell(kompass.current, v) < 5) return;
      kompass.current = v;
      if (!fraGps.current) setRetning(v);
    })
      .then(legg)
      .catch(() => {});
    return () => {
      aktiv = false;
      av.forEach((f) => f());
    };
  }, []);

  return { pos, retning };
}
