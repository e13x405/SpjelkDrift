// Pennen: én bevegelse i kartet blir til steder, vei eller plass. Streken tegnes på et eget lerret over kartet, så den
// følger hånda uten forsinkelse, og glir på plass når man slipper.
import * as maplibregl from "maplibre-gl";
import type { Geometry, Position } from "geojson";
import { flushSync } from "react-dom";
import { useEffect, useRef } from "react";
import { kartfarger } from "../../../kart/farger";
import { avstandTilFormer, erNaer, finnBit, harBit, kjentBit, NAER_M, type Bitt } from "../../../kart/biter";
import { finnFlate } from "../../../kart/flatefinner";
import { antallOyer, arealAv, formerAv, geometriAvFormer, type Form } from "../../../kart/former";
import { useKart } from "../../../kart/Kart";
import { avstandM, lengdeM, punktIRing, visAreal, visMeter } from "../../../lib/geo";
import { medBiter, tolkForm } from "./plassform";
import { tolk, Veifolger, type Stedpunkt, type Strek, type Tolkning, type Veispor } from "./strek";
import type { Nett } from "./useVeinett";
import { meterPerPx } from "./Veihandtak";

const GLI_MS = 340;
const BLI_BORTE_MS = 220;
/** Så nær kanten (piksler) flytter kartet seg med mens man tegner. */
const KANT = 22;
const VENT_PA_VEIER_MS = 8000;
/** Musa må stå så lenge stille før flaten under den regnes ut. */
const FLATE_VENT_MS = 60;
/** Lenger ute enn dette (meter per piksel) er flatene for små til å treffe. */
const FLATE_MPP = 1.6;

export const roligBevegelse = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const mykt = (t: number) => 1 - (1 - t) ** 3;

export function navnPa(t: Tolkning): string {
  switch (t.slag) {
    case "steder":
      return t.id.length === 1 ? "1 sted" : `${t.id.length} steder`;
    case "vei":
      return `Vei · ${visMeter(Math.round(t.meter))}`;
    case "omrade":
      return `Ny plass · ${visAreal(t.m2)}`;
    case "veier":
      return "Alle veiene inni";
    case "fri":
      return `Fri strek · ${visMeter(Math.round(t.meter))}`;
    case "form":
      return `${t.navn} · ${visAreal(t.m2)}`;
    case "flate":
      return `Ny plass · ${flatetekst(t.form)}`;
    case "punkt":
      return "Bare et punkt";
  }
}

/** Mindre enn dette er bare en rand av plassen. */
const MINST_IGJEN_M2 = 15;
const bittekst = (n: number) => `Ta med ${n} ${n === 1 ? "bit" : "biter"}`;
const flatetekst = (f: Form) => {
  const n = antallOyer([f]);
  return visAreal(arealAv(geometriAvFormer([f]))) + (n ? ` uten ${n} ${n === 1 ? "øy" : "øyer"}` : "");
};
const iForm = ([ytre, ...oyer]: Form, p: Position) => punktIRing(ytre, p) && !oyer.some((o) => punktIRing(o, p));

interface Pagar {
  p: Position[];
  mpp: number;
  folger: Veifolger;
  /** Antall punkter som er sendt til veifølgeren. */
  sendt: number;
  /** Utgaven av veinettet det er lest mot. */
  versjon: number;
  spor: Veispor | null;
  finger: boolean;
  /** Pekeren på skjermen nå. */
  x: number;
  y: number;
  /** Har pekeren vært et stykke inne på kartet? Først da flytter kartet seg ved kanten. */
  inne: boolean;
  steder: Stedpunkt[];
  /** Biter av kartet streken har gått over, og hvor mange ganger den er sett der. */
  biter: Map<Bitt, number>;
}
/** Det et trykk på en bit av kartet gjør: legger den til plassen som er valgt, tar den bort, eller lager en ny plass. */
export type Bitvalg = { bit: Bitt; hva: "med" | "bort" | "ny" };
interface Glir {
  fra: Position[];
  til: Position[];
  ring: boolean;
  farge: string;
  start: number;
  ferdig: (() => void) | null;
}
/** Flaten som fylles ut fra trykket. */
interface Vokser {
  geometry: Geometry;
  p: Position;
  start: number;
  ferdig: (() => void) | null;
}

/** `antall` punkter med lik avstand langs en linje. */
function jevnt(l: Position[], antall: number): Position[] {
  const hele = lengdeM(l);
  if (!hele) return Array.from({ length: antall }, () => l[0]);
  const ut: Position[] = [];
  let [i, for_] = [1, 0];
  let ledd = avstandM(l[0], l[1]);
  for (let n = 0; n < antall; n++) {
    const mal = (hele * n) / (antall - 1);
    while (i < l.length - 1 && for_ + ledd < mal) {
      for_ += ledd;
      i++;
      ledd = avstandM(l[i - 1], l[i]);
    }
    const t = ledd ? Math.min(1, (mal - for_) / ledd) : 0;
    ut.push([l[i - 1][0] + (l[i][0] - l[i - 1][0]) * t, l[i - 1][1] + (l[i][1] - l[i - 1][1]) * t]);
  }
  return ut;
}

const omlop = (r: Position[]) => r.reduce((n, p, i) => n + (r[(i + 1) % r.length][0] - p[0]) * (r[(i + 1) % r.length][1] + p[1] - 2 * r[0][1]), 0);

/** Ringen med samme retning og start som streken, så den ikke vrenger seg når den glir på plass. */
function somStreken(ring: Position[], strek: Position[]): Position[] {
  let r = Math.sign(omlop(ring)) === Math.sign(omlop(strek)) ? ring : ring.slice().reverse();
  r = jevnt([...r, r[0]], 161).slice(0, -1);
  const i = r.reduce((b, p, j) => (avstandM(p, strek[0]) < avstandM(r[b], strek[0]) ? j : b), 0);
  return [...r.slice(i), ...r.slice(0, i), r[i]];
}

export function Penn({
  aktiv,
  nett,
  steder,
  nesteNr,
  plass,
  ramme,
  velgBiter,
  naerSted,
  onStart,
  onStrek,
  onTrykk,
  onFlate,
  onBit,
  onTomt,
}: {
  /** Tegner ett drag en strek, eller flytter det kartet? */
  aktiv: boolean;
  nett: Nett;
  steder: Stedpunkt[];
  nesteNr: number;
  /** Den nye plassen som er valgt. En strek over eller rundt noe i den endrer formen. */
  plass: { key: string; geometry: Geometry } | null;
  /** Når noe skal velges, er et drag en ramme rundt det og ikke noe nytt på ruta. */
  ramme: { tekst: (ring: Position[]) => string; ferdig: (ring: Position[]) => void } | null;
  /** Kan man trykke på bitene i kartet nå? */
  velgBiter: boolean;
  /** Stedet under pekeren, med teksten som skal stå ved den. En bit av kartet går foran når det er `svak`. */
  naerSted: (x: number, y: number) => { tekst: string; svak?: boolean } | null;
  onStart: () => void;
  onStrek: (alle: Tolkning[]) => void;
  /** Gir false når det ikke er noe der man trykket. Da ser pennen etter en flate. */
  onTrykk: (p: Position, x: number, y: number, finger: boolean) => boolean;
  onFlate: (p: Position, form: Form) => void;
  onBit: (p: Position, valg: Bitvalg) => void;
  onTomt: (p: Position) => void;
}) {
  const kart = useKart();
  const lerret = useRef<HTMLCanvasElement>(null);
  const merke = useRef<HTMLDivElement>(null);
  const na = { aktiv, nett, steder, nesteNr, plass, ramme, velgBiter, naerSted, onStart, onStrek, onTrykk, onFlate, onBit, onTomt };
  const cb = useRef(na);
  cb.current = na;

  useEffect(() => {
    if (kart) kart.getCanvas().style.cursor = aktiv ? "crosshair" : "";
  }, [kart, aktiv]);

  useEffect(() => {
    if (!kart) return;
    const c = lerret.current!;
    const g = c.getContext("2d")!;
    const f = kartfarger();
    kart.boxZoom.disable();
    let pagar: Pagar | null = null;
    let glir: Glir[] = [];
    let peker: { stykke: Position[] | null } | null = null;
    let vokser: Vokser | null = null;
    /** Flaten under musa, slik den blir ved et trykk. */
    let flateUnder: Form | null = null;
    /** Er den regnet ut i det fineste kartet? */
    let flateFerdig = false;
    let flateklokke = 0;
    let forklokke = 0;
    /** Biten av kartet under musa. */
    let bitUnder: Bitvalg | null = null;
    /** Musa sist den sto over kartet, så den leses på nytt når kartet er klart. */
    let sistOver: maplibregl.MapMouseEvent | null = null;
    /** Øker når musa eller fingeren har gått videre, så sene svar ikke brukes. */
    let flatenr = 0;
    /** Trykket som venter på kartet. Musa kan flytte seg imens, men et nytt trykk eller en strek overtar. */
    let leter = 0;
    let trykknr = 0;
    let bilde = 0;
    let borte = false;
    const flate = kart.getCanvasContainer();

    const tegnSnart = () => {
      bilde ||= requestAnimationFrame(tegn);
    };
    const px = (p: Position): [number, number] => {
      const q = kart.project([p[0], p[1]]);
      return [q.x, q.y];
    };
    const visMerke = (tekst: string | null, x = 0, y = 0, finger = false) => {
      const m = merke.current;
      if (!m) return;
      m.style.opacity = tekst ? "1" : "0";
      if (!tekst) return;
      if (m.textContent !== tekst) m.textContent = tekst;
      // Over fingeren, ellers ligger den under hånda. Aldri utenfor kartet.
      const b = m.offsetWidth;
      const sx = finger ? x - b / 2 : x + 16;
      m.style.transform = `translate(${Math.max(8, Math.min(c.clientWidth - b - 8, sx))}px, ${Math.max(8, finger ? y - 72 : y + 16)}px)`;
    };

    const storrelse = () => {
      const skala = window.devicePixelRatio || 1;
      const [b, h] = [c.clientWidth, c.clientHeight];
      if (c.width !== Math.round(b * skala) || c.height !== Math.round(h * skala)) [c.width, c.height] = [Math.round(b * skala), Math.round(h * skala)];
      g.setTransform(skala, 0, 0, skala, 0, 0);
      g.clearRect(0, 0, b, h);
      g.lineCap = g.lineJoin = "round";
    };
    const sti = (l: [number, number][], myk: boolean, lukk = false) => {
      g.beginPath();
      if (!l.length) return;
      g.moveTo(l[0][0], l[0][1]);
      if (myk) {
        for (let i = 1; i < l.length - 1; i++) g.quadraticCurveTo(l[i][0], l[i][1], (l[i][0] + l[i + 1][0]) / 2, (l[i][1] + l[i + 1][1]) / 2);
        g.lineTo(l.at(-1)![0], l.at(-1)![1]);
      } else for (const p of l.slice(1)) g.lineTo(p[0], p[1]);
      if (lukk) g.closePath();
    };
    const formsti = (geo: Geometry) => {
      g.beginPath();
      for (const r of formerAv(geo).flat()) {
        r.map(px).forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
        g.closePath();
      }
    };
    const dra = (farge: string, bredde: number, styrke = 1) => {
      g.globalAlpha = styrke;
      g.strokeStyle = farge;
      g.lineWidth = bredde;
      g.stroke();
      g.globalAlpha = 1;
    };
    const fyll = (farge: string, styrke: number) => {
      g.globalAlpha = styrke;
      g.fillStyle = farge;
      g.fill("evenodd");
      g.globalAlpha = 1;
    };
    /** Hva et trykk på biten gjør. Null når et trykk der ikke skal gjøre noe med den. */
    let naerPlass: { geometry: Geometry | null; svar: Map<Bitt, boolean> } = { geometry: null, svar: new Map() };
    const bitvalg = (bit: Bitt | null | undefined): Bitvalg | null => {
      if (!bit) return null;
      const { plass } = cb.current;
      if (!plass) return { bit, hva: "ny" };
      const former = formerAv(plass.geometry);
      // Den siste biten kan ikke tas bort slik. Da er det hele plassen som skal ut.
      if (harBit(former, bit)) return arealAv(plass.geometry) - bit.m2 > MINST_IGJEN_M2 ? { bit, hva: "bort" } : null;
      if (naerPlass.geometry !== plass.geometry) naerPlass = { geometry: plass.geometry, svar: new Map() };
      const naer = naerPlass.svar.get(bit) ?? erNaer(former, bit.form);
      naerPlass.svar.set(bit, naer);
      return { bit, hva: naer ? "med" : "ny" };
    };
    const kanVelgeBiter = (p: Position) => cb.current.velgBiter && !cb.current.ramme && meterPerPx(kart, p[1]) <= FLATE_MPP;
    /** Bitene streken tar med, når den begynner på eller ved plassen som er valgt. */
    const nyeBiter = (s: Pagar): Bitt[] => {
      const { plass } = cb.current;
      if (!plass || !s.biter.size) return [];
      const former = formerAv(plass.geometry);
      return [...s.biter].flatMap(([b, ganger]) => (ganger > 1 && !harBit(former, b) ? [b] : []));
    };
    const samleBiter = (s: Pagar, fra: Position, til: Position) => {
      if (!cb.current.plass || !kanVelgeBiter(til)) return;
      const n = Math.ceil(avstandM(fra, til) / (3 * s.mpp)) || 1;
      for (let i = 1; i <= n; i++) {
        const b = kjentBit([fra[0] + ((til[0] - fra[0]) * i) / n, fra[1] + ((til[1] - fra[1]) * i) / n]);
        if (b) s.biter.set(b, (s.biter.get(b) ?? 0) + 1);
      }
    };
    const begynnerVed = (s: Pagar, plass: { geometry: Geometry }) => avstandTilFormer(formerAv(plass.geometry), s.p[0]) < NAER_M;

    /** Alt som er mulig for streken. Er en plass valgt, gjelder den først. */
    const lesStrek = (s: Pagar): Tolkning[] => {
      const strek = somStrek(s);
      const { plass } = cb.current;
      if (!plass) return tolk(strek, medXy(s), s.spor);
      const form = tolkForm(strek, plass);
      const biter = nyeBiter(s);
      const andre = tolk(strek, medXy(s), s.spor);
      if (!biter.length) return [...form, ...andre];
      const geometry = medBiter(plass.geometry, biter.map((b) => b.form));
      const med: Tolkning = { slag: "form", key: plass.key, navn: bittekst(biter.length), geometry, bort: null, m2: arealAv(geometry) };
      return form.length ? [...form, med, ...andre] : begynnerVed(s, plass) ? [med, ...andre] : [...andre, med];
    };

    const somStrek = (s: Pagar): Strek => ({ p: s.p, xy: s.p.map(px), mpp: s.mpp });
    const medXy = (s: Pagar) => s.steder.map((punkt) => ({ punkt, xy: px(punkt.p) }));

    /** Nye veier er på plass, så streken må leses på nytt fra starten. */
    function forfra(s: Pagar) {
      s.folger = new Veifolger(cb.current.nett.bil, s.mpp);
      s.sendt = 0;
      s.versjon = cb.current.nett.versjon;
    }

    function tegnStrek(s: Pagar) {
      const { ramme } = cb.current;
      if (ramme) {
        const xy = s.p.map(px);
        sti(xy, true, true);
        fyll(f.action, 0.22);
        sti(xy, true);
        dra(f.bg, 8);
        dra(f.action, 4);
        return visMerke(ramme.tekst(s.p), s.x, s.y, s.finger);
      }
      const strek = somStrek(s);
      if (s.versjon !== cb.current.nett.versjon) forfra(s);
      if (s.sendt < s.p.length) {
        for (; s.sendt < s.p.length; s.sendt++) s.folger.leggTil(s.p[s.sendt]);
        s.spor = s.folger.spor();
      }
      const { xy } = strek;
      const { plass } = cb.current;
      const biter = nyeBiter(s);
      if (plass && biter.length && begynnerVed(s, plass) && !tolkForm(strek, plass).length) {
        for (const b of biter) {
          formsti(geometriAvFormer([b.form]));
          fyll(f.action, 0.35);
          dra(f.action, 2.5);
        }
        sti(xy, true);
        dra(f.bg, 8, 0.7);
        dra(f.action, 4);
        return visMerke(`${bittekst(biter.length)} · ${visAreal(biter.reduce((n, b) => n + b.m2, 0))}`, s.x, s.y, s.finger);
      }
      const alle = medXy(s);
      const t = [...(plass ? tolkForm(strek, plass) : []), ...tolk(strek, alle, s.spor)][0];
      if (t.slag === "form") {
        if (t.bort) {
          formsti(t.bort);
          fyll(f.crit, 0.3);
        } else {
          sti(xy, true, true);
          fyll(f.action, 0.3);
        }
        sti(xy, true);
        dra(f.bg, 8);
        dra(t.bort ? f.crit : f.action, 4);
      } else if (t.slag === "vei") {
        sti(xy, true);
        dra(f.ok, 5, 0.3);
        sti(t.linje.map(px), false);
        dra(f.bg, 10);
        dra(f.ok, 6);
      } else {
        const runde = t.slag === "omrade" || t.slag === "veier" || (t.slag === "steder" && t.ring);
        if (runde) {
          sti(xy, true, true);
          fyll(t.slag === "veier" ? f.ok : f.action, 0.22);
          sti([xy.at(-1)!, xy[0]], false);
          g.setLineDash([2, 9]);
          dra(f.action, 4);
          g.setLineDash([]);
        }
        sti(xy, true);
        dra(f.bg, 10);
        dra(t.slag === "veier" ? f.ok : t.slag === "fri" ? f.muted : f.action, 6);
        if (t.slag === "steder") {
          // Stedene får nummeret sitt med en gang streken treffer dem.
          t.id.forEach((id, i) => {
            const her = alle.find((x) => x.punkt.id === id);
            if (!her) return;
            g.beginPath();
            g.arc(her.xy[0], her.xy[1], 14, 0, 7);
            fyll(f.action, 1);
            dra(f.bg, 2);
            if (t.ring) return;
            g.fillStyle = f.onAction;
            g.font = `600 14px ${getComputedStyle(document.body).fontFamily}`;
            g.textAlign = "center";
            g.textBaseline = "middle";
            g.fillText(String(cb.current.nesteNr + i), her.xy[0], her.xy[1] + 0.5);
          });
        }
      }
      visMerke(cb.current.nett.henter && t.slag === "fri" ? "Henter veiene …" : navnPa(t), s.x, s.y, s.finger);
    }

    function tegn(na: number) {
      bilde = 0;
      storrelse();
      let mer = false;
      glir = glir.filter((x) => {
        const t = (na - x.start) / GLI_MS;
        const u = (na - x.start - GLI_MS - 120) / BLI_BORTE_MS;
        if (u >= 1) return false;
        mer = true;
        if (t >= 1 && x.ferdig) {
          const ferdig = x.ferdig;
          x.ferdig = null;
          ferdig();
        }
        const k = mykt(Math.max(0, Math.min(1, t)));
        const l = x.fra.map((p, i) => px([p[0] + (x.til[i][0] - p[0]) * k, p[1] + (x.til[i][1] - p[1]) * k]));
        const styrke = 1 - Math.max(0, u);
        sti(l, false, x.ring);
        if (x.ring) fyll(x.farge, 0.25 * (1 - Math.max(0, Math.min(1, t * 4 - 4))));
        dra(f.bg, 9, styrke);
        dra(x.farge, 5.5 - 1 * k, styrke);
        return true;
      });
      if (vokser) {
        const t = (na - vokser.start) / GLI_MS;
        const [x, y] = px(vokser.p);
        const lengst = Math.max(...formerAv(vokser.geometry)[0][0].map((q) => Math.hypot(px(q)[0] - x, px(q)[1] - y)));
        g.save();
        g.beginPath();
        g.arc(x, y, Math.max(1, lengst * mykt(Math.min(1, Math.max(0, t)))), 0, 7);
        g.clip();
        formsti(vokser.geometry);
        fyll(f.action, 0.3);
        dra(f.action, 3);
        g.restore();
        if (t < 1) mer = true;
        else {
          const { ferdig } = vokser;
          vokser = null;
          ferdig?.();
          // Kartet tegner plassen fra neste bilde av.
          tegnSnart();
        }
      }
      if (pagar) {
        kantflytt(pagar);
        tegnStrek(pagar);
      } else if (peker?.stykke) {
        sti(peker.stykke.map(px), false);
        dra(f.bg, 10, 0.8);
        dra(f.ok, 6, 0.55);
      } else if (bitUnder && !vokser) {
        const farge = bitUnder.hva === "bort" ? f.crit : f.action;
        formsti(geometriAvFormer([bitUnder.bit.form]));
        fyll(farge, 0.28);
        dra(farge, 2.5);
      } else if (flateUnder && !vokser) {
        formsti(geometriAvFormer([flateUnder]));
        fyll(f.action, 0.18);
        dra(f.action, 2, 0.9);
      }
      if (mer) tegnSnart();
    }

    function kantflytt(s: Pagar) {
      const [b, h] = [c.clientWidth, c.clientHeight];
      const fart = (v: number, maks: number) => (v < KANT ? v - KANT : v > maks - KANT ? v - maks + KANT : 0) / 3;
      const [dx, dy] = [fart(s.x, b), fart(s.y, h)].map((v) => Math.max(-14, Math.min(14, v)));
      if (!dx && !dy) s.inne = true;
      else if (s.inne) {
        kart!.panBy([dx, dy], { duration: 0 });
        nyttPunkt(s);
        tegnSnart();
      }
    }

    function nyttPunkt(s: Pagar) {
      const q = kart!.unproject([s.x, s.y]);
      const p: Position = [q.lng, q.lat];
      const [ax, ay] = px(s.p.at(-1)!);
      if (Math.hypot(ax - s.x, ay - s.y) < 2.5) return;
      samleBiter(s, s.p.at(-1)!, p);
      s.p.push(p);
      cb.current.nett.hent([p]);
    }

    /** Alt som glir på plass, legges på ruta med en gang. */
    function gjorFerdig() {
      for (const x of glir) {
        x.ferdig?.();
        x.ferdig = null;
      }
      glir = [];
      const { ferdig } = vokser ?? {};
      vokser = null;
      ferdig?.();
    }
    function glemFlate() {
      flatenr++;
      clearTimeout(flateklokke);
      if (!flateUnder && !bitUnder) return;
      flateUnder = null;
      bitUnder = null;
      tegnSnart();
    }
    /** Biten legges på med en gang, og vokser ut fra trykket. */
    function brukBit(p: Position, valg: Bitvalg) {
      glemFlate();
      const ferdig = () => cb.current.onBit(p, valg);
      if (valg.hva === "bort" || roligBevegelse()) return ferdig();
      vokser = { geometry: geometriAvFormer([valg.bit.form]), p, start: performance.now(), ferdig };
      tegnSnart();
    }
    /** Trykket traff verken sted eller vei. Viser kartet en flate der, blir den en plass. */
    async function trykkFlate(p: Position, x: number, y: number, finger: boolean) {
      const kjent = flateUnder && flateFerdig && iForm(flateUnder, p) ? flateUnder : null;
      glemFlate();
      if (!kjent && meterPerPx(kart!, p[1]) > FLATE_MPP) return cb.current.onTomt(p);
      const klokke = setTimeout(() => visMerke("Finner kanten …", x, y, finger), 150);
      const nr = ++trykknr;
      leter = nr;
      const valg = !kjent && kanVelgeBiter(p) ? bitvalg(await finnBit(p)) : null;
      const form = valg ? null : (kjent ?? (await finnFlate(p)));
      clearTimeout(klokke);
      if (borte || nr !== leter) return;
      leter = 0;
      if (valg) return visMerke(null), brukBit(p, valg);
      visMerke(null);
      if (!form) return cb.current.onTomt(p);
      const ferdig = () => cb.current.onFlate(p, form);
      if (roligBevegelse()) return ferdig();
      vokser = { geometry: geometriAvFormer([form]), p, start: performance.now(), ferdig };
      tegnSnart();
    }

    async function slipp(s: Pagar) {
      const { ramme } = cb.current;
      if (ramme) {
        pagar = null;
        visMerke(null);
        tegnSnart();
        return ramme.ferdig(s.p);
      }
      const les = () => {
        forfra(s);
        for (; s.sendt < s.p.length; s.sendt++) s.folger.leggTil(s.p[s.sendt], s.sendt === s.p.length - 1);
        s.spor = s.folger.spor();
        return lesStrek(s);
      };
      let alle = les();
      // Rekker ikke veiene fram før en strek langs veien er ferdig, venter vi på dem og leser den på nytt.
      const slutt = Date.now() + VENT_PA_VEIER_MS;
      const mangler = () => !cb.current.nett.klar(s.p.filter((_, i) => i % 8 === 0));
      if ((alle[0].slag === "fri" || alle[0].slag === "vei") && mangler()) {
        while (!borte && mangler() && cb.current.nett.henter && Date.now() < slutt) await new Promise((r) => setTimeout(r, 80));
        if (borte) return;
        alle = les();
      }
      const t = alle[0];
      if (pagar === s) pagar = null;
      visMerke(null);
      const ferdig = () => cb.current.onStrek(alle);
      if (roligBevegelse() || !("linje" in t || t.slag === "omrade")) {
        ferdig();
        return tegnSnart();
      }
      const ring = t.slag === "omrade";
      glir.push({
        fra: jevnt(ring ? [...s.p, s.p[0]] : s.p, 161),
        til: ring ? somStreken(t.ring, s.p) : jevnt(t.linje, 161),
        ring,
        farge: ring ? f.action : f.ok,
        start: performance.now(),
        ferdig,
      });
      tegnSnart();
    }

    // Nettleseren melder et klikk når en runde slutter der den begynte. Det er ikke et trykk.
    let nettopp = -Infinity;
    let stopp: (() => void) | null = null;
    const ned = (e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) => {
      const o = e.originalEvent;
      const finger = "touches" in o;
      if (finger && o.touches.length > 1) return stopp?.();
      if (e.defaultPrevented || (o.target as Element | null)?.closest("[data-handtak]")) return;
      const knapp = finger ? 0 : (o as MouseEvent).button;
      // Høyre og midtre museknapp flytter alltid kartet.
      const flytter = knapp !== 0;
      if (!flytter && !cb.current.aktiv) return;
      e.preventDefault();
      const boks = flate.getBoundingClientRect();
      const start = e.point;
      let sist = { x: start.x, y: start.y };
      let s: Pagar | null = null;
      const beveg = (ev: PointerEvent) => {
        if (!ev.isPrimary) return;
        const her = (q: PointerEvent) => ({ x: q.clientX - boks.left, y: q.clientY - boks.top });
        const na = her(ev);
        if (flytter) {
          kart.panBy([sist.x - na.x, sist.y - na.y], { duration: 0 });
          sist = na;
          return;
        }
        if (!s) {
          if (Math.hypot(na.x - start.x, na.y - start.y) < (finger ? 8 : 4)) return;
          gjorFerdig();
          cb.current.onStart();
          const mpp = meterPerPx(kart, e.lngLat.lat);
          s = {
            p: [[e.lngLat.lng, e.lngLat.lat]], mpp, folger: new Veifolger(cb.current.nett.bil, mpp), sendt: 0, versjon: cb.current.nett.versjon, spor: null,
            finger, ...na, inne: false, steder: cb.current.steder, biter: new Map(),
          };
          pagar = s;
          peker = null;
          leter = 0;
          glemFlate();
        }
        for (const q of ev.getCoalescedEvents?.() ?? []) {
          Object.assign(s, her(q));
          nyttPunkt(s);
        }
        Object.assign(s, na);
        nyttPunkt(s);
        tegnSnart();
      };
      const rydd = () => {
        window.removeEventListener("pointermove", beveg);
        window.removeEventListener("pointerup", opp);
        window.removeEventListener("pointercancel", avbryt);
        window.removeEventListener("keydown", tast, true);
        stopp = null;
      };
      const avbryt = () => {
        rydd();
        if (!s) return;
        pagar = null;
        visMerke(null);
        tegnSnart();
      };
      const opp = (ev: PointerEvent) => {
        if (!ev.isPrimary) return;
        rydd();
        if (!s) return;
        nettopp = performance.now();
        void slipp(s);
      };
      const tast = (ev: KeyboardEvent) => {
        if (ev.key !== "Escape" || !s) return;
        ev.preventDefault();
        ev.stopPropagation();
        avbryt();
      };
      stopp = avbryt;
      window.addEventListener("pointermove", beveg);
      window.addEventListener("pointerup", opp);
      window.addEventListener("pointercancel", avbryt);
      window.addEventListener("keydown", tast, true);
    };

    const klikk = (e: maplibregl.MapMouseEvent) => {
      if (pagar || performance.now() - nettopp < 80) return;
      leter = 0;
      // Biten fra forrige trykk må være på plassen før vi ser hva dette gjør.
      flushSync(gjorFerdig);
      peker = null;
      visMerke(null);
      tegnSnart();
      const finger = (e.originalEvent as PointerEvent).pointerType === "touch";
      const p: Position = [e.lngLat.lng, e.lngLat.lat];
      const { x, y } = e.point;
      const under = cb.current.naerSted(x, y);
      const valg = kanVelgeBiter(p) && (!under || under.svak) ? bitvalg(kjentBit(p)) : null;
      if (valg && foranVeien(valg, p, finger)) brukBit(p, valg);
      else if (cb.current.onTrykk(p, x, y, finger)) glemFlate();
      else if (!cb.current.ramme) void trykkFlate(p, x, y, finger);
    };

    /** Uten en valgt plass er et trykk på en vei veien, men en parkeringsplass går foran veien over den. */
    const foranVeien = ({ bit, hva }: Bitvalg, p: Position, finger: boolean) => hva !== "ny" || bit.slag === "plass" || !veiVed(kart, cb.current.nett, p, finger);

    // Musepekeren viser hva et trykk vil gjøre.
    const fin = window.matchMedia("(pointer: fine)").matches;
    const over = (e: maplibregl.MapMouseEvent) => {
      if (!fin || pagar || stopp || e.originalEvent.buttons) return;
      sistOver = e;
      if (leter) return;
      const { x, y } = e.point;
      const p: Position = [e.lngLat.lng, e.lngLat.lat];
      const overMarkor = (e.originalEvent.target as Element | null)?.closest(".maplibregl-marker");
      const sted = overMarkor ? null : cb.current.naerSted(x, y);
      if (!overMarkor && cb.current.aktiv && kanVelgeBiter(p) && (!sted || sted.svak)) {
        const bit = kjentBit(p);
        if (bit === undefined) {
          setTimeout(() => {
            if (borte || sistOver !== e) return;
            void finnBit(p).then(() => !borte && !pagar && sistOver === e && kjentBit(p) !== undefined && over(e));
          }, FLATE_VENT_MS);
        }
        const valg = bitvalg(bit);
        if (valg && foranVeien(valg, p, false)) {
          const { m2, slag, form } = valg.bit;
          const hva = valg.hva === "med" ? { plass: "Ta med plassen", smal: "Ta med", vei: "Ta med veien" }[slag] : "Ta bort";
          visMerke(valg.hva === "ny" ? `Ny plass · ${flatetekst(form)}` : `${hva} · ${visAreal(m2)}`, x, y);
          if (bitUnder?.bit === valg.bit && bitUnder.hva === valg.hva) return;
          glemFlate();
          peker = null;
          bitUnder = valg;
          return tegnSnart();
        }
      }
      const t = sted || overMarkor || cb.current.ramme ? null : veiVed(kart, cb.current.nett, p, false);
      const hadde = peker?.stykke;
      peker = { stykke: t };
      visMerke(sted ? sted.tekst : t ? `Legg til veien · ${visMeter(Math.round(lengdeM(t)))}` : null, x, y);
      if (t || hadde) tegnSnart();
      if (bitUnder) glemFlate();
      if (sted || overMarkor || t || !cb.current.aktiv || cb.current.ramme || meterPerPx(kart, p[1]) > FLATE_MPP) return glemFlate();
      // Kartet leses fortsatt. Da vet vi ikke ennå om det er en bit her.
      if (cb.current.velgBiter && kjentBit(p) === undefined) return glemFlate();
      const vis = (form: Form) => visMerke(`Ny plass · ${flatetekst(form)}`, x, y);
      if (flateUnder && iForm(flateUnder, p)) return vis(flateUnder);
      glemFlate();
      const nr = flatenr;
      flateklokke = window.setTimeout(async () => {
        const bruk = (form: Form | null, ferdig: boolean) => {
          if (borte || nr !== flatenr || !form) return;
          flateUnder = form;
          flateFerdig = ferdig;
          vis(form);
          tegnSnart();
        };
        bruk(await finnFlate(p, (f) => bruk(f, false)), true);
      }, FLATE_VENT_MS);
    };
    const ut = () => {
      sistOver = null;
      if (pagar || leter) return;
      peker = null;
      glemFlate();
      visMerke(null);
      tegnSnart();
    };
    const hentUtsnitt = () => {
      if (kart.getZoom() < 13.5) return;
      const b = kart.getBounds();
      cb.current.nett.hent([b.getSouthWest().toArray(), b.getNorthEast().toArray()]);
      // Kartet rundt midten leses på forhånd, så flaten er klar når man trykker.
      clearTimeout(forklokke);
      forklokke = window.setTimeout(lesMidten, 250);
    };
    const lesMidten = () => {
      const midt = kart.getCenter();
      if (meterPerPx(kart, midt.lat) > FLATE_MPP) return;
      void finnBit([midt.lng, midt.lat]).then((b) => (b ? null : finnFlate([midt.lng, midt.lat])));
    };
    const ikkeMeny = (e: Event) => e.preventDefault();
    const naer = () => (pagar || glir.length || peker?.stykke || flateUnder || bitUnder || vokser) && tegnSnart();

    kart.on("mousedown", ned);
    kart.on("touchstart", ned);
    kart.on("click", klikk);
    kart.on("mousemove", over);
    kart.on("mouseout", ut);
    kart.on("move", naer);
    kart.on("moveend", hentUtsnitt);
    flate.addEventListener("contextmenu", ikkeMeny);
    hentUtsnitt();
    return () => {
      borte = true;
      clearTimeout(flateklokke);
      clearTimeout(forklokke);
      stopp?.();
      cancelAnimationFrame(bilde);
      kart.off("mousedown", ned);
      kart.off("touchstart", ned);
      kart.off("click", klikk);
      kart.off("mousemove", over);
      kart.off("mouseout", ut);
      kart.off("move", naer);
      kart.off("moveend", hentUtsnitt);
      flate.removeEventListener("contextmenu", ikkeMeny);
    };
  }, [kart]);

  return (
    <>
      <canvas ref={lerret} aria-hidden className="pointer-events-none absolute inset-0 z-[5] size-full" />
      <div
        ref={merke}
        aria-hidden
        style={{ opacity: 0 }}
        className="tall pointer-events-none absolute top-0 left-0 z-10 rounded-full bg-text px-3.5 py-1.5 text-sm font-semibold whitespace-nowrap text-bg"
      />
    </>
  );
}

/** Veistykket under et trykk, fra kryss til kryss. Fingeren får litt mer slingring enn musa. */
export function veiVed(kart: maplibregl.Map, nett: Nett, p: Position, finger: boolean): Position[] | null {
  const mpp = meterPerPx(kart, p[1]);
  // Langt ute ligger veiene så tett at et trykk ikke kan bety én av dem.
  if (mpp > 5) return null;
  const t = nett.bil.naermeste(p, (finger ? 14 : 9) * mpp);
  const l = t && nett.bil.stykke(t);
  return l && lengdeM(l) > 5 ? l : null;
}

