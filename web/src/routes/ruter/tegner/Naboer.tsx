// Det som ligger inntil plassen som er valgt, med et pluss på hver bit. Ett trykk tar den med.
import { useEffect, useMemo, useState } from "react";
import type { Position } from "geojson";
import { avstandTilFormer, biterVed, harBit, type Bitt } from "../../../kart/biter";
import { geometriAvFormer, type Form } from "../../../kart/former";
import { GeoJsonLag, useKart } from "../../../kart/Kart";
import { naboLag } from "../../../kart/lag";
import { Markor } from "../../../kart/Markor";
import { midtpunkt, visAreal } from "../../../lib/geo";
import { meterPerPx } from "./Veihandtak";

/** Så nær (meter) må en bit ligge for å få et pluss. Kantstein og smale øyer er i mellom. */
const INNTIL_M = 6;
/** Plusset står et stykke inn på biten, så det er klart hvilken det hører til. */
const INN_M = 9;
/** Lenger ute enn dette (meter per piksel) blir det for tett med pluss. */
const PLUSS_MPP = 1.6;
const MELLOM_PX = 44;

export function Naboer({ former, onTaMed, onAntall }: { former: Form[]; onTaMed: (p: Position, b: Bitt) => void; onAntall: (n: number) => void }) {
  const kart = useKart();
  const [biter, setBiter] = useState<Bitt[]>([]);
  const [visning, setVisning] = useState(0);
  useEffect(() => {
    if (!kart) return;
    let borte = false;
    const les = () => {
      const c = kart.getCenter();
      const midt: Position = [c.lng, c.lat];
      const p = avstandTilFormer(former, midt) < 100 ? midt : midtpunkt(geometriAvFormer(former));
      if (p) void biterVed(p).then((b) => !borte && setBiter(b));
      setVisning((n) => n + 1);
    };
    les();
    kart.on("moveend", les);
    return () => {
      borte = true;
      kart.off("moveend", les);
    };
  }, [kart, former]);

  const naboer = useMemo(
    () =>
      biter.flatMap((bit) => {
        if (harBit(former, bit)) return [];
        const inntil = bit.naboer().some((n) => harBit(former, n)) || bit.form[0].some((p) => avstandTilFormer(former, p) < INNTIL_M);
        if (!inntil) return [];
        // Det nærmeste punktet som ligger litt inne på biten, ellers det som ligger lengst inne.
        const punkter = [bit.midt, ...bit.punkter].map((p) => ({ p, m: avstandTilFormer(former, p) })).sort((a, b) => a.m - b.m);
        return [{ bit, p: (punkter.find((x) => x.m >= INN_M) ?? punkter[punkter.length - 1]).p }];
      }),
    [biter, former],
  );
  useEffect(() => onAntall(naboer.length), [naboer.length]);

  const pluss = useMemo(() => {
    if (!kart || meterPerPx(kart, kart.getCenter().lat) > PLUSS_MPP) return [];
    const satt: { x: number; y: number }[] = [];
    return naboer
      .slice()
      .sort((a, b) => b.bit.m2 - a.bit.m2)
      .filter(({ p }) => {
        const q = kart.project([p[0], p[1]]);
        if (satt.some((s) => Math.hypot(s.x - q.x, s.y - q.y) < MELLOM_PX)) return false;
        satt.push(q);
        return true;
      });
  }, [kart, naboer, visning]);

  const geo = useMemo(
    () => ({ type: "FeatureCollection" as const, features: naboer.map(({ bit }) => ({ type: "Feature" as const, properties: {}, geometry: geometriAvFormer([bit.form]) })) }),
    [naboer],
  );
  return (
    <>
      <GeoJsonLag id="naboer" data={geo} lag={naboLag()} />
      {pluss.map(({ bit, p }) => (
        <Markor key={bit.midt.join()} lon={p[0]} lat={p[1]} onKlikk={() => onTaMed(p, bit)}>
          <button type="button" title="Ta med" aria-label={`Ta med ${visAreal(bit.m2)}`} className="group grid size-12 place-items-center">
            <span className="sprett grid size-7 place-items-center rounded-full border-2 border-action bg-bg text-text group-hover:bg-action group-hover:text-on-action">
              <svg viewBox="0 0 16 16" aria-hidden className="size-4 fill-none stroke-current" strokeWidth={2.5} strokeLinecap="round">
                <path d="M8 3v10M3 8h10" />
              </svg>
            </span>
          </button>
        </Markor>
      ))}
    </>
  );
}
