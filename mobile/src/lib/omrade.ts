// Steder som er tegnet som et område (parkeringsplass, gårdsplass): er bilen inne på området, hvor
// langt er det til kanten, og hvor skal kartet stå. Rene funksjoner uten native moduler.
import type { Rute, Sted } from "./sesongdrift";
import { meter } from "./sporfilter";

type Punkt = { lat: number; lon: number };
/** GeoJSON-ringer: den ytre først, så øyer som ikke skal brøytes. */
export type Ringer = number[][][];
export type Omrade = { id: string; navn: string | null; siteId: string; flater: Ringer[] };

const RAD = Math.PI / 180;
const M_PER_GRAD = 111_320;

function flaterFra(geometri: unknown): Ringer[] {
  const g = geometri as { type?: string; coordinates?: unknown } | null | undefined;
  if (g?.type === "Polygon") return [g.coordinates as Ringer];
  if (g?.type === "MultiPolygon") return g.coordinates as Ringer[];
  return [];
}

function iFlate(p: Punkt, ringer: Ringer): boolean {
  let inne = false;
  // Partall antall kryssinger over alle ringene betyr utenfor, eller inne på en øy.
  for (const r of ringer)
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [x1, y1] = r[i];
      const [x2, y2] = r[j];
      if (y1 > p.lat !== y2 > p.lat && p.lon < ((x2 - x1) * (p.lat - y1)) / (y2 - y1) + x1) inne = !inne;
    }
  return inne;
}

const iFlater = (p: Punkt, flater: Ringer[]) => flater.some((f) => iFlate(p, f));

/** Avstand i meter fra p til linjestykket a–b, der alt er i meter. */
function tilLinje(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l = dx * dx + dy * dy;
  const k = l === 0 ? 0 : Math.min(Math.max(((px - ax) * dx + (py - ay) * dy) / l, 0), 1);
  return Math.hypot(px - ax - k * dx, py - ay - k * dy);
}

/** Meter til den nærmeste av linjene. */
function tilKant(p: Punkt, linjer: number[][][]): number {
  const kx = M_PER_GRAD * Math.cos(p.lat * RAD);
  let best = Infinity;
  for (const r of linjer)
    for (let i = 1; i < r.length; i++)
      best = Math.min(best, tilLinje(0, 0, (r[i - 1][0] - p.lon) * kx, (r[i - 1][1] - p.lat) * M_PER_GRAD, (r[i][0] - p.lon) * kx, (r[i][1] - p.lat) * M_PER_GRAD));
  return best;
}

/** Meter til kanten av området, 0 når punktet er inne på det. */
export function tilOmrade(p: Punkt, flater: Ringer[]): number {
  return iFlater(p, flater) ? 0 : tilKant(p, flater.flat());
}

/** Meter til det som er tegnet for stedet, vei eller område. Null når det bare er et punkt. */
export function tilTegning(p: Punkt, geometri: unknown): number | null {
  const flater = flaterFra(geometri);
  if (flater.length > 0) return tilOmrade(p, flater);
  const g = geometri as { type?: string; coordinates?: unknown } | null | undefined;
  const linjer = g?.type === "LineString" ? [g.coordinates as number[][]] : g?.type === "MultiLineString" ? (g.coordinates as number[][][]) : [];
  return linjer.length > 0 ? tilKant(p, linjer) : null;
}

/** Områdene på turen: stedene som er tegnet som en flate. */
export function lagOmrader(stopp: { site_id: string; name: string }[], steder: { id: string; geometry?: unknown }[]): Omrade[] {
  const geometri = new Map(steder.map((s) => [s.id, s.geometry]));
  return stopp.flatMap((s) => {
    const flater = flaterFra(geometri.get(s.site_id));
    return flater.length > 0 ? [{ id: s.site_id, navn: s.name, siteId: s.site_id, flater }] : [];
  });
}

/** Det som tegnes på kartet for ruta: veiene i den, og stedene som er tegnet som en flate. */
export function medOmrader(veier: Rute["roads"], siteIds: string[], steder: Pick<Sted, "id" | "name" | "geometry">[]): Rute["roads"] {
  const flater = steder.filter((s) => siteIds.includes(s.id) && flaterFra(s.geometry).length > 0);
  return flater.length === 0 ? veier : [...veier, ...flater.map((s) => ({ id: s.id, kind: "omrade", name: s.name, geometry: s.geometry ?? {} }))];
}

function grenser(flater: Ringer[]) {
  const alle = flater.flatMap((f) => f[0]);
  const lon = alle.map((p) => p[0]);
  const lat = alle.map((p) => p[1]);
  return { v: Math.min(...lon), o: Math.max(...lon), s: Math.min(...lat), n: Math.max(...lat) };
}

/** Lengre hopp enn dette mellom to punkter er ikke kjørt i rett linje. */
const MAKS_HOPP_M = 40;

/** Deler sporet der det er hull, så kartet ikke tegner en strek over snø som ikke er brøytet. */
export function strekninger<T extends Punkt>(punkter: T[]): T[][] {
  const ut: T[][] = [];
  for (const p of punkter) {
    const siste = ut.at(-1);
    if (siste && meter(siste.at(-1)!, p) <= MAKS_HOPP_M) siste.push(p);
    else ut.push([p]);
  }
  return ut.filter((s) => s.length > 1);
}

/**
 * Runder hjørnene mellom målingene, slik bilen svinger. Endene flyttes ikke. Bare til tegning: de lagrede punktene er
 * urørt. Målingene midles ikke med naboene, for da ble sporet dårligere i svingene.
 */
export function glatt(s: Punkt[]): Punkt[] {
  if (s.length < 3) return s;
  const mellom = (a: Punkt, b: Punkt, k: number) => ({ lat: a.lat + (b.lat - a.lat) * k, lon: a.lon + (b.lon - a.lon) * k });
  const ut = [s[0]];
  for (let i = 1; i < s.length; i++) ut.push(mellom(s[i - 1], s[i], 0.25), mellom(s[i - 1], s[i], 0.75));
  ut.push(s[s.length - 1]);
  return ut;
}

/**
 * Kameraet som viser hele området med nord opp, i den synlige delen av kartet. Kartet står i ro mens bilen
 * kjører fram og tilbake. Er området for stort til å vises på én gang, følger kartet bilen i stedet.
 */
export function omradeKamera(flater: Ringer[], pos: Punkt, skjerm: { hoyde: number; bredde: number; topp: number; ark: number }) {
  const g = grenser(flater);
  const kx = M_PER_GRAD * Math.cos(pos.lat * RAD);
  const synlig = Math.max(skjerm.hoyde - skjerm.topp - skjerm.ark, 120);
  const mPerPunkt = Math.max(((g.n - g.s) * M_PER_GRAD) / (synlig - 40), ((g.o - g.v) * kx) / (skjerm.bredde - 40), 0.12);
  const stort = mPerPunkt > 0.8;
  const skala = stort ? 0.6 : mPerPunkt;
  const midt = stort ? pos : { lat: (g.n + g.s) / 2, lon: (g.o + g.v) / 2 };
  // Midten av den synlige delen ligger over eller under midten av skjermen.
  const ned = (skjerm.hoyde / 2 - (skjerm.topp + synlig / 2)) * skala;
  const synligM = skala * skjerm.hoyde;
  return {
    center: { latitude: midt.lat - ned / M_PER_GRAD, longitude: midt.lon },
    heading: 0,
    mPerPunkt: skala,
    altitude: synligM / (2 * Math.tan(Math.PI / 12)),
    zoom: Math.log2((156_543 * Math.cos(pos.lat * RAD) * skjerm.hoyde) / synligM),
  };
}
