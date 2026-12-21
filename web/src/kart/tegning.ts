// Tilstand for å tegne ett sted: vei (snapper til veinettet), område eller punkt.
import type { Feature, FeatureCollection, Geometry, Position } from "geojson";
import { useMemo, useRef, useState } from "react";
import { snapp } from "../lib/drift";
import { arealM2, lengdeM } from "../lib/geo";

export type Verktoy = "vei" | "omrade" | "punkt";

interface Vei {
  /** Klikkene. Første er start, resten er slutten på hvert segment. */
  klikk: Position[];
  /** Ett segment per klikk etter det første. Rett strek til snappingen har svart. */
  segmenter: Position[][];
  /** Ett løpenummer per segment, så et sent svar ikke havner på et nytt segment etter angre. */
  ider: number[];
}

export function verktoyFor(g: Geometry | null | undefined): Verktoy | null {
  if (!g) return null;
  if (g.type === "LineString") return "vei";
  if (g.type === "Polygon") return "omrade";
  if (g.type === "Point") return "punkt";
  return null;
}

export function useTegning(start: Geometry | null | undefined) {
  const [verktoy, setVerktoy] = useState<Verktoy>(verktoyFor(start) ?? "punkt");
  const [vei, setVei] = useState<Vei>(() =>
    start?.type === "LineString"
      ? { klikk: [start.coordinates[0], start.coordinates.at(-1)!], segmenter: [start.coordinates], ider: [0] }
      : { klikk: [], segmenter: [], ider: [] },
  );
  const [omrade, setOmrade] = useState<Position[]>(() =>
    start?.type === "Polygon" ? start.coordinates[0].slice(0, -1) : [],
  );
  const [punkt, setPunkt] = useState<Position | null>(() => (start?.type === "Point" ? start.coordinates : null));
  const [snapperIkke, setSnapperIkke] = useState(false);
  const [venter, setVenter] = useState(0);
  const [folgVeien, setFolgVeien] = useState(true);
  const teller = useRef(0);

  function klikk(p: Position) {
    if (verktoy === "punkt") return setPunkt(p);
    if (verktoy === "omrade") return setOmrade((o) => [...o, p]);

    const forrige = vei.klikk.at(-1);
    if (!forrige) return setVei({ klikk: [p], segmenter: [], ider: [] });
    const id = ++teller.current;
    setVei((s) => ({ klikk: [...s.klikk, p], segmenter: [...s.segmenter, [forrige, p]], ider: [...s.ider, id] }));
    if (!folgVeien) return;
    setVenter((n) => n + 1);
    snapp(forrige, p)
      .then((linje) => {
        if (!linje) return setSnapperIkke(true);
        setSnapperIkke(false);
        setVei((s) => {
          const indeks = s.ider.indexOf(id);
          if (indeks < 0) return s; // angret i mellomtiden
          const segmenter = s.segmenter.slice();
          segmenter[indeks] = linje;
          return { ...s, segmenter };
        });
      })
      .catch(() => setSnapperIkke(true))
      .finally(() => setVenter((n) => n - 1));
  }

  function angre() {
    if (verktoy === "punkt") return setPunkt(null);
    if (verktoy === "omrade") return setOmrade((o) => o.slice(0, -1));
    setVei((s) => ({ klikk: s.klikk.slice(0, -1), segmenter: s.segmenter.slice(0, -1), ider: s.ider.slice(0, -1) }));
  }

  function nullstill() {
    setVei({ klikk: [], segmenter: [], ider: [] });
    setOmrade([]);
    setPunkt(null);
    setSnapperIkke(false);
  }

  const veiLinje = useMemo(() => {
    const ut: Position[] = [];
    for (const s of vei.segmenter) {
      for (const p of s) {
        const sist = ut.at(-1);
        if (!sist || sist[0] !== p[0] || sist[1] !== p[1]) ut.push(p);
      }
    }
    return ut;
  }, [vei.segmenter]);

  const geometri: Geometry | null = useMemo(() => {
    if (verktoy === "vei") return veiLinje.length >= 2 ? { type: "LineString", coordinates: veiLinje } : null;
    if (verktoy === "omrade")
      return omrade.length >= 3 ? { type: "Polygon", coordinates: [[...omrade, omrade[0]]] } : null;
    return punkt ? { type: "Point", coordinates: punkt } : null;
  }, [verktoy, veiLinje, omrade, punkt]);

  const mal = useMemo(() => {
    if (verktoy === "vei") return { lengde: lengdeM(veiLinje) };
    if (verktoy === "omrade") return { areal: arealM2(omrade) };
    return {};
  }, [verktoy, veiLinje, omrade]);

  /** Det som tegnes i kartet: streken/flaten og knekkpunktene man har klikket. */
  const visning: FeatureCollection = useMemo(() => {
    const f: Feature[] = [];
    if (geometri) f.push({ type: "Feature", properties: { del: "form" }, geometry: geometri });
    else if (verktoy === "omrade" && omrade.length === 2)
      f.push({ type: "Feature", properties: { del: "form" }, geometry: { type: "LineString", coordinates: omrade } });
    const knekk = verktoy === "vei" ? vei.klikk : verktoy === "omrade" ? omrade : [];
    knekk.forEach((p, i) =>
      f.push({
        type: "Feature",
        properties: { del: "knekk", siste: i === knekk.length - 1 && verktoy === "vei" },
        geometry: { type: "Point", coordinates: p },
      }),
    );
    return { type: "FeatureCollection", features: f };
  }, [geometri, verktoy, vei.klikk, omrade]);

  const tom = verktoy === "vei" ? vei.klikk.length === 0 : verktoy === "omrade" ? omrade.length === 0 : !punkt;

  /** Antall punkter som er satt, så hjelpeteksten kan si hva neste klikk gjør. */
  const antall = verktoy === "vei" ? vei.klikk.length : verktoy === "omrade" ? omrade.length : punkt ? 1 : 0;

  return {
    verktoy, setVerktoy, klikk, angre, nullstill, geometri, visning, mal, tom, snapperIkke,
    venter: venter > 0, folgVeien, setFolgVeien, antall,
    /** Hjørnene i området som tegnes (uten gjentatt sluttpunkt), og en setter, så de kan dras og få nye punkter imellom. */
    omradePunkter: omrade, settOmrade: setOmrade,
  };
}
