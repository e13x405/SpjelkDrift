// Posisjon og retning til kartet, filtrert for hopp, så prikken går jevnt.
// Under tur brukes bare turens egen strøm fra gps.ts: en strøm til, som endres når skjermen låses, kan stoppe sporingen
// på iPhone. Uten tur går det ingen strøm der, så da leses posisjonen her mens kartet vises. Den vises bare på
// skjermen, og blir verken lagret eller sendt.
import * as Location from "expo-location";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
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
  // Den første målingen er ofte grov. En mye bedre måling tas alltid imot, ellers står det «Svak GPS» til bilen kjører.
  if (ny.noyaktighet < forrige.noyaktighet / 2) return true;
  if ((ny.fart ?? 0) < STILLE_FART && d < Math.max(ny.noyaktighet, 8)) return false;
  if (ny.t - forrige.t > MAKS_PAUSE_MS) return true;
  // Et mye dårligere punkt enn det forrige er ofte et hopp (f.eks. mellom høye hus).
  if (ny.noyaktighet > 40 && ny.noyaktighet > forrige.noyaktighet * 2) return false;
  if (d / ((ny.t - forrige.t) / 1000) > MAKS_FART) return false;
  return true;
}

const forskjell = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

/** `utenTur`: det pågår ingen tur. `lov`: appen får bruke posisjonen. */
export function useKartPosisjon({ utenTur, lov }: { utenTur: boolean; lov: boolean }) {
  const [pos, setPos] = useState<KartPosisjon | null>(null);
  const [retning, setRetning] = useState<number | null>(null);
  const forrige = useRef<KartPosisjon | null>(null);
  const kompass = useRef<number | null>(null);
  const fraGps = useRef(false);

  const ta = useCallback((p: Location.LocationObject) => {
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
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!utenTur || !lov) return;
      let abonnement: Promise<Location.LocationSubscription | null> | null = null;
      const stopp = () => {
        void abonnement?.then((a) => a?.remove());
        abonnement = null;
      };
      const start = () => {
        // Uten krav om avstand, så målingen blir bedre også når telefonen ligger stille.
        abonnement ??= Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 2_000, distanceInterval: 0 }, ta).catch((e) => {
          console.warn("Fikk ikke posisjon til kartet", e);
          return null;
        });
      };
      if (AppState.currentState !== "background") start();
      const app = AppState.addEventListener("change", (s) => (s === "active" ? start() : s === "background" && stopp()));
      return () => {
        app.remove();
        stopp();
      };
    }, [utenTur, lov, ta]),
  );

  useEffect(() => {
    let aktiv = true;
    const av: (() => void)[] = [];
    const legg = (s: { remove: () => void }) => (aktiv ? av.push(() => s.remove()) : s.remove());

    av.push(vedPosisjon(ta));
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
    // Kompasset virker først når appen har fått lov, og det kan skje mens kartet vises.
  }, [lov]);

  return { pos, retning };
}
