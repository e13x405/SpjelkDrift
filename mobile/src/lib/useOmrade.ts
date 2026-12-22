// Området bilen er inne på, og hva som er kjørt der på denne turen. Sporet leses fra telefonen når bilen
// kommer inn, så det er der også etter at appen har vært lukket, og fylles på med hver måling fra kartet.
import { useEffect, useMemo, useRef, useState } from "react";
import type { KartPosisjon } from "./kartposisjon";
import * as lager from "./lager";
import { Dekning, strekninger, tilOmrade, type Omrade } from "./omrade";
import { meter } from "./sporfilter";

type P = { lat: number; lon: number };

/** Bilen må så langt ut før området er forlatt, så vending ute i veien ikke bytter visning. */
const UTE_M = 15;
/** Dårligere målinger enn dette sier ikke hvor skjæret har vært. */
const MAKS_UNOYAKTIGHET_M = 20;
const MIN_STEG_M = 2;

export function useOmrade(turId: string | undefined, omrader: Omrade[], pos: KartPosisjon | null, skjaerM: number, fra: number) {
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
      .sporSiden(turId, fra, MAKS_UNOYAKTIGHET_M)
      .catch(() => [])
      .then((s) => {
        if (!aktiv) return;
        lest.current = true;
        setPunkter((nye) => [...s.filter((p) => tilOmrade(p, omrade.flater) <= UTE_M), ...nye]);
      });
    return () => {
      aktiv = false;
    };
  }, [turId, omrade?.id, fra]);

  useEffect(() => {
    if (!omrade || !pos || !lest.current || pos.noyaktighet > MAKS_UNOYAKTIGHET_M || pos.t < fra) return;
    if (tilOmrade(pos, omrade.flater) > UTE_M) return;
    setPunkter((p) => (p.length > 0 && meter(p[p.length - 1], pos) < MIN_STEG_M ? p : [...p, { lat: pos.lat, lon: pos.lon }]));
  }, [pos]);

  // Rutenettet fylles på med de nye punktene, og lages på nytt bare når området, bredden eller sporet byttes.
  const nett = useRef<{ nokkel: string; d: Dekning; antall: number; forste?: P } | null>(null);
  const andel = useMemo(() => {
    if (!omrade) return 0;
    const nokkel = `${omrade.id} ${skjaerM} ${fra}`;
    let n = nett.current;
    if (!n || n.nokkel !== nokkel || n.antall > punkter.length || n.forste !== punkter[0])
      n = nett.current = { nokkel, d: new Dekning(omrade.flater, skjaerM), antall: 0, forste: punkter[0] };
    for (let i = Math.max(n.antall, 1); i < punkter.length; i++) n.d.kjor(punkter[i - 1], punkter[i]);
    n.antall = punkter.length;
    return n.d.andel;
  }, [omrade, punkter, skjaerM, fra]);

  const kjort = useMemo(() => strekninger(punkter), [punkter]);
  return { omrade, andel, kjort };
}
