// Området bilen er inne på, og hvor den har kjørt der på denne turen. Sporet leses fra telefonen når bilen
// kommer inn, så det er der også etter at appen har vært lukket, og fylles på med hver måling fra kartet.
import { useEffect, useMemo, useRef, useState } from "react";
import type { KartPosisjon } from "./kartposisjon";
import * as lager from "./lager";
import { glatt, strekninger, tilOmrade, type Omrade } from "./omrade";
import { meter } from "./sporfilter";

type P = { lat: number; lon: number };

/** Bilen må så langt ut før området er forlatt, så vending ute i veien ikke bytter visning. */
const UTE_M = 15;
/** Dårligere målinger enn dette sier ikke hvor bilen har vært. */
const MAKS_UNOYAKTIGHET_M = 20;
const MIN_STEG_M = 2;

export function useOmrade(turId: string | undefined, omrader: Omrade[], pos: KartPosisjon | null) {
  const [id, setId] = useState<string | null>(null);
  const omrade = omrader.find((o) => o.id === id) ?? null;
  const [punkter, setPunkter] = useState<P[]>([]);
  // Målinger som kommer mens sporet leses, legges til etterpå.
  const lest = useRef(false);

  useEffect(() => {
    if (!pos || pos.noyaktighet > 50) return;
    if (omrade && tilOmrade(pos, omrade.flater) <= UTE_M) return;
    setId(omrader.find((o) => tilOmrade(pos, o.flater) === 0)?.id ?? null);
  }, [pos, omrader, omrade]);

  useEffect(() => {
    setPunkter([]);
    lest.current = false;
    if (!turId || !omrade) return;
    let aktiv = true;
    lager
      .sporSiden(turId, 0, MAKS_UNOYAKTIGHET_M)
      .catch(() => [])
      .then((s) => {
        if (!aktiv) return;
        lest.current = true;
        setPunkter((nye) => [...s.filter((p) => tilOmrade(p, omrade.flater) <= UTE_M), ...nye]);
      });
    return () => {
      aktiv = false;
    };
  }, [turId, omrade?.id]);

  useEffect(() => {
    if (!omrade || !pos || !lest.current || pos.noyaktighet > MAKS_UNOYAKTIGHET_M) return;
    if (tilOmrade(pos, omrade.flater) > UTE_M) return;
    setPunkter((p) => (p.length > 0 && meter(p[p.length - 1], pos) < MIN_STEG_M ? p : [...p, { lat: pos.lat, lon: pos.lon }]));
  }, [pos]);

  // Pilen glir fram til den siste målingen, så sporet stopper ved den forrige. Ellers ligger det foran bilen.
  const kjort = useMemo(() => {
    const siste = punkter[punkter.length - 1];
    const underPilen = !!siste && siste.lat === pos?.lat && siste.lon === pos.lon;
    return strekninger(underPilen ? punkter.slice(0, -1) : punkter).map(glatt);
  }, [punkter, pos]);

  // Hvor mye GPS-en bommer, jevnet ut. Sporet er like bredt som dette, og skal ikke vokse og krympe hvert sekund.
  const jevn = useRef<number | null>(null);
  const [bommerM, setBommerM] = useState(5);
  useEffect(() => {
    if (!pos) return;
    jevn.current = jevn.current == null ? pos.noyaktighet : jevn.current + (pos.noyaktighet - jevn.current) * 0.1;
    // Telefonen er ofte for optimistisk, så aldri under 3 m.
    const m = Math.min(Math.max(jevn.current, 3), 20);
    setBommerM((naa) => (Math.abs(m - naa) >= 1 ? Math.round(m) : naa));
  }, [pos]);
  return { omrade, kjort, bommerM };
}
