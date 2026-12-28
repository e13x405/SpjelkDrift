// Endrer formen på plassen som er valgt, med samme strek som ellers: tvers over deler den, og en runde klipper ut en øy
// eller legger til en bit.
import type { Geometry, Position } from "geojson";
import polygonClipping, { type MultiPolygon, type Polygon } from "polygon-clipping";
import { arealAv, formerAv, geometriAvFormer, type Form } from "../../../kart/former";
import { arealM2, avstandM, punktIRing } from "../../../lib/geo";
import { erRunde, forenkle, pxLengde, rettOpp, type Strek, type Tolkning } from "./strek";

/** Kuttet er en så smal stripe (meter). */
const KUTT_M = 0.1;
/** Så langt (piksler) fortsetter kuttet forbi der hånda slapp, så det går helt over kanten. */
const FORBI_PX = 18;
/** Biter mindre enn dette er rusk etter regningen. */
const RUSK_M2 = 3;

const tilPoly = (g: Geometry) => (g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : []) as MultiPolygon;
const lukk = (r: Position[]) => [[...r, r[0]]] as Polygon;

const rydd = (m: MultiPolygon): Form[] =>
  formerAv({ type: "MultiPolygon", coordinates: m })
    .map(([ytre, ...oyer]) => [ytre, ...oyer.filter((o) => arealM2(o) >= RUSK_M2)])
    .filter(([ytre]) => arealM2(ytre) >= RUSK_M2);

function stripe(l: Position[], forbi: number): Polygon[] {
  const kLon = 111_320 * Math.cos((l[0][1] * Math.PI) / 180);
  const kLat = 110_574;
  return l.slice(1).map((b, i) => {
    const a = l[i];
    const [dx, dy] = [(b[0] - a[0]) * kLon, (b[1] - a[1]) * kLat];
    const m = Math.hypot(dx, dy) || 1;
    const [ux, uy] = [dx / m, dy / m];
    const punkt = (p: Position, langs: number, ut: number): Position => [p[0] + (ux * langs - uy * ut) / kLon, p[1] + (uy * langs + ux * ut) / kLat];
    const h = KUTT_M / 2;
    const [for_, etter] = [i === 0 ? forbi : h, i === l.length - 2 ? forbi : h];
    return lukk([punkt(a, -for_, h), punkt(b, etter, h), punkt(b, etter, -h), punkt(a, -for_, -h)]);
  });
}

/** Plassen med bitene i tillegg. Biter fra kartet ligger helt inntil hverandre, så de blir ett stykke. */
export const medBiter = (g: Geometry, biter: Form[]): Geometry =>
  geometriAvFormer(rydd(polygonClipping.union(tilPoly(g), ...biter.map((b) => tilPoly(geometriAvFormer([b]))))));

/** Plassen uten biten, eller null når det ikke blir noe igjen. */
export function utenBit(g: Geometry, bit: Form): Geometry | null {
  const igjen = rydd(polygonClipping.difference(tilPoly(g), tilPoly(geometriAvFormer([bit]))));
  return igjen.length ? geometriAvFormer(igjen) : null;
}

/** Måtene streken kan endre plassen på. Tom når den ikke har noe med plassen å gjøre. */
export function tolkForm(s: Strek, plass: { key: string; geometry: Geometry }): Tolkning[] {
  const { key } = plass;
  const hel = tilPoly(plass.geometry);
  const former = formerAv(plass.geometry);
  const til = (navn: string, f: Form[], bort: Form[]): Tolkning[] =>
    f.length ? [{ slag: "form", key, navn, geometry: geometriAvFormer(f), bort: bort.length ? geometriAvFormer(bort) : null, m2: arealAv(geometriAvFormer(f)) }] : [];
  const inne = (p: Position) => former.some(([ytre]) => punktIRing(ytre, p));

  // Inne på plassen er små øyer vanlige, så der holder det at streken nesten lukker seg.
  const [a, b] = [s.xy[0], s.xy[s.xy.length - 1]];
  const nestenLukket = pxLengde(s.xy) > 24 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.3 * pxLengde(s.xy);
  if (erRunde(s) || (nestenLukket && s.p.every(inne))) {
    const andel = s.p.filter(inne).length / s.p.length;
    if (!andel) return [];
    const ring = lukk(rettOpp(s.p, s.mpp));
    const bort = rydd(polygonClipping.intersection(hel, ring));
    const klipp = bort.length ? til("Klipp ut", rydd(polygonClipping.difference(hel, ring)), bort) : [];
    const mer = til("Legg til", rydd(polygonClipping.union(hel, ring)), []);
    return andel > 0.6 ? [...klipp, ...mer] : [...mer, ...klipp];
  }

  // Et kutt begynner og slutter utenfor, eller like ved kanten, og går ikke langt forbi plassen.
  const l = forenkle(s.p, 3 * s.mpp);
  const forbi = FORBI_PX * s.mpp;
  const treff = s.p.flatMap((p, i) => (inne(p) ? [i] : []));
  if (!treff.length) return [];
  const [forste, siste] = [treff[0], treff[treff.length - 1]];
  const langs = (a: number, b: number) => s.p.slice(a, b).reduce((n, p, i) => n + avstandM(p, s.p[a + i + 1]), 0);
  const inni = langs(forste, siste);
  if (langs(0, forste) + langs(siste, s.p.length - 1) > Math.max(1.5 * inni, 60 * s.mpp)) return [];
  const biter = rydd(polygonClipping.difference(hel, ...stripe(l, forbi)));
  if (biter.length <= former.length) return [];
  const sortert = biter.sort((a, b) => arealM2(b[0]) - arealM2(a[0]));
  return [...til("Del av", sortert.slice(0, 1), sortert.slice(1)), ...til("Behold den andre biten", sortert.slice(1), sortert.slice(0, 1))];
}
