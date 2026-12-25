// Det man bygger i rutetegneren: ett navn og én liste i kjørerekkefølge. Rene funksjoner, og en historikk med angre
// og gjenta. Nye steder og områder ligger som utkast til ruta lagres, så Angre aldri etterlater seg løse steder.
import type { Geometry, Position } from "geojson";
import { useCallback, useState } from "react";
import type { Veinett } from "../../../kart/veinett";
import { avstandM, lengdeM, midtpunkt } from "../../../lib/geo";
import { nyId } from "../../../lib/uuid";
import type { Rute, StedType } from "../../../lib/typer";

/** Et trykk på en vei. `m` er hvor langt unna veien kan ligge for at punktet skal følge den. 0 betyr fri strek. */
export interface Anker {
  p: Position;
  m: number;
}
export type Veislag = "jobb" | "transport";

export interface Stedsteg {
  type: "sted";
  /** Id-en til stedet. */
  key: string;
}
/** Et sted eller område som er tegnet nå og lages når ruta lagres. */
export interface Nyttsteg {
  type: "nytt";
  key: string;
  navn: string;
  slag: StedType;
  kunde: string;
  adresse: string | null;
  geometry: Geometry;
}
export interface Veisteg {
  type: "vei";
  key: string;
  slag: Veislag;
  navn: string;
  geometry: Geometry;
  /** Punktene man kan dra i, og streken mellom dem. Tomme for et veifelt med mange veier. */
  anker: Anker[];
  deler: Position[][];
}
export type Steg = Stedsteg | Nyttsteg | Veisteg;
export interface Plan {
  navn: string;
  steg: Steg[];
  /** Ny form på steder som er lagret fra før. Lagres sammen med ruta. */
  former: Readonly<Record<string, Geometry>>;
  /** Ruter som er slått sammen med denne, og om de skal slettes når den lagres. */
  slatt: { id: string; navn: string; slett: boolean }[];
}

export const erOmradeGeo = (g: Geometry) => g.type === "Polygon" || g.type === "MultiPolygon";

const likt = (a: Position, b: Position) => a[0] === b[0] && a[1] === b[1];

export function sammen(deler: Position[][]): Position[] {
  const ut: Position[] = [];
  for (const d of deler) for (const p of d) if (!ut.length || !likt(ut[ut.length - 1], p)) ut.push(p);
  return ut;
}

/** Streken mellom to trykk: langs veien når begge ligger på veinettet, ellers rett fram. */
export function strekk(nett: Veinett, a: Anker, b: Anker): { linje: Position[]; fulgte: boolean } {
  const ta = a.m > 0 ? nett.naermeste(a.p, a.m) : null;
  const tb = b.m > 0 ? nett.naermeste(b.p, b.m) : null;
  const vei = ta && tb ? nett.vei(ta, tb) : null;
  return { linje: vei ?? [ta?.p ?? a.p, tb?.p ?? b.p], fulgte: !!vei };
}

export function veisteg(slag: Veislag, anker: Anker[], deler: Position[][], navn = ""): Veisteg {
  return { type: "vei", key: nyId(), slag, navn, geometry: { type: "LineString", coordinates: sammen(deler) }, anker, deler };
}

/** Så nær må et lagret punkt ligge en vei for at det skal følge den når naboen flyttes. */
const LAGRET_M = 8;

/** Finner knekkene i en lagret strek (Douglas-Peucker), så den får noen få punkter å dra i. */
function knekk(l: Position[], fra: number, til: number, toleranse: number): number[] {
  const kLon = Math.cos((l[fra][1] * Math.PI) / 180);
  const [ax, ay] = [l[fra][0] * kLon, l[fra][1]];
  const [vx, vy] = [l[til][0] * kLon - ax, l[til][1] - ay];
  let best = 0;
  let hvor = -1;
  for (let i = fra + 1; i < til; i++) {
    const [px, py] = [l[i][0] * kLon - ax, l[i][1] - ay];
    const t = Math.max(0, Math.min(1, (px * vx + py * vy) / (vx * vx + vy * vy || 1)));
    const d = Math.hypot(px - t * vx, py - t * vy) * 111_000;
    if (d > best) [best, hvor] = [d, i];
  }
  return hvor < 0 || best < toleranse ? [] : [...knekk(l, fra, hvor, toleranse), hvor, ...knekk(l, hvor, til, toleranse)];
}

export function fraLagret(g: Geometry): Pick<Veisteg, "anker" | "deler"> {
  if (g.type !== "LineString" || g.coordinates.length < 2) return { anker: [], deler: [] };
  const l = g.coordinates;
  const indekser = [0, ...knekk(l, 0, l.length - 1, Math.max(25, lengdeM(l) / 12)), l.length - 1];
  return {
    anker: indekser.map((i) => ({ p: l[i], m: LAGRET_M })),
    deler: indekser.slice(1).map((i, n) => l.slice(indekser[n], i + 1)),
  };
}

export function planFra(r: Rute | null, navn: string): Plan {
  if (!r) return { navn, steg: [], former: {}, slatt: [] };
  return {
    navn: r.name,
    former: {},
    slatt: [],
    steg: r.steps.flatMap((s): Steg[] => {
      if (s.kind === "sted") return r.site_ids[s.index] ? [{ type: "sted", key: r.site_ids[s.index] }] : [];
      const v = r.roads[s.index];
      if (!v) return [];
      const geometry = v.geometry as unknown as Geometry;
      return [{ type: "vei", key: nyId(), slag: v.kind as Veisteg["slag"], navn: v.name ?? "", geometry, ...fraLagret(geometry) }];
    }),
  };
}

/** Planen med ny form på én plass. Var det bare et punkt, er det en parkeringsplass nå. */
export function formet(p: Plan, key: string, geometry: Geometry): Plan {
  if (!p.steg.some((x) => x.key === key && x.type === "nytt")) return { ...p, former: { ...p.former, [key]: geometry } };
  return {
    ...p,
    steg: p.steg.map((x) =>
      x.key === key && x.type === "nytt" ? { ...x, geometry, slag: x.geometry.type === "Point" && x.slag === "privat" ? ("parkering" as const) : x.slag } : x,
    ),
  };
}

/** Legger inn det den andre ruta har og denne mangler, bakerst og i samme rekkefølge. */
export function slaSammen(p: Plan, annen: Rute): Plan {
  const har = new Set(p.steg.map((s) => s.key));
  const nye = planFra(annen, "").steg.filter((s) => !har.has(s.key));
  return { ...p, steg: [...p.steg, ...nye], slatt: [...p.slatt.filter((x) => x.id !== annen.id), { id: annen.id, navn: annen.name, slett: false }] };
}

/** Flytter et punkt på en strek. Bare strekkene på hver side regnes på nytt. */
export function flyttAnker(nett: Veinett, v: Veisteg, i: number, a: Anker): Veisteg {
  const anker = v.anker.map((x, j) => (j === i ? a : x));
  const deler = v.deler.map((d, j) => (j === i - 1 || j === i ? strekk(nett, anker[j], anker[j + 1]).linje : d));
  return { ...v, anker, deler, geometry: { type: "LineString", coordinates: sammen(deler) } };
}

/** Et nytt punkt midt på strekk `i`. Streken ser lik ut til punktet flyttes. */
export function delStrekk(v: Veisteg, i: number): Veisteg {
  const d = midtdelt(v.deler[i]);
  return {
    ...v,
    anker: [...v.anker.slice(0, i + 1), { p: d.p, m: LAGRET_M }, ...v.anker.slice(i + 1)],
    deler: [...v.deler.slice(0, i), d.fore, d.etter, ...v.deler.slice(i + 1)],
  };
}

export function utenAnker(nett: Veinett, v: Veisteg, i: number): Veisteg {
  const anker = v.anker.filter((_, j) => j !== i);
  const deler =
    i === 0 ? v.deler.slice(1)
    : i === v.anker.length - 1 ? v.deler.slice(0, -1)
    : [...v.deler.slice(0, i - 1), strekk(nett, v.anker[i - 1], v.anker[i + 1]).linje, ...v.deler.slice(i + 1)];
  return { ...v, anker, deler, geometry: { type: "LineString", coordinates: sammen(deler) } };
}

/** Punktet halvveis langs en strek, og delene på hver side. */
export function midtdelt(l: Position[]): { p: Position; fore: Position[]; etter: Position[] } {
  let igjen = lengdeM(l) / 2;
  for (let i = 1; i < l.length; i++) {
    const m = avstandM(l[i - 1], l[i]);
    if (m >= igjen) {
      const t = m ? igjen / m : 0;
      const p = [l[i - 1][0] + (l[i][0] - l[i - 1][0]) * t, l[i - 1][1] + (l[i][1] - l[i - 1][1]) * t];
      return { p, fore: [...l.slice(0, i), p], etter: [p, ...l.slice(i)] };
    }
    igjen -= m;
  }
  return { p: l[l.length - 1], fore: l, etter: [l[l.length - 1], l[l.length - 1]] };
}

/** Der bilen kommer inn på og ut av et steg. */
export function ender(s: Steg, stedpunkt: (id: string) => Position | null): [Position, Position] | null {
  if (s.type === "vei" && s.geometry.type === "LineString") return [s.geometry.coordinates[0], s.geometry.coordinates.at(-1)!];
  const p = s.type === "sted" ? stedpunkt(s.key) : midtpunkt(s.geometry);
  return p && [p, p];
}

export const veiMeter = (g: Geometry) =>
  g.type === "LineString" ? lengdeM(g.coordinates) : g.type === "MultiLineString" ? g.coordinates.reduce((n, l) => n + lengdeM(l), 0) : 0;

/** Setter inn etter steget `etter`, ellers bakerst. */
export function settInn(steg: Steg[], nye: Steg[], etter: string | null): Steg[] {
  const i = etter ? steg.findIndex((s) => s.key === etter) : -1;
  return i < 0 ? [...steg, ...nye] : [...steg.slice(0, i + 1), ...nye, ...steg.slice(i + 1)];
}

const MAKS = 100;

/** Angre og gjenta. Endringer med samme `samle` rett etter hverandre (skrive, dra) blir ett steg. */
export function useHistorie<T>(lagStart: () => T) {
  const [h, setH] = useState<{ fortid: T[]; na: T; framtid: T[]; samle?: string }>(() => ({ fortid: [], na: lagStart(), framtid: [] }));
  const endre = useCallback((fn: (n: T) => T, samle?: string) => {
    setH((x) => {
      const na = fn(x.na);
      if (na === x.na) return x;
      if (samle && samle === x.samle) return { ...x, na };
      return { fortid: [...x.fortid.slice(1 - MAKS), x.na], na, framtid: [], samle };
    });
  }, []);
  /** Retter det som står nå uten å lage et steg i historikken, for svar som kommer etterpå. */
  const rett = useCallback((fn: (n: T) => T) => setH((x) => ({ ...x, na: fn(x.na) })), []);
  const angre = useCallback(
    () => setH((x) => (x.fortid.length ? { fortid: x.fortid.slice(0, -1), na: x.fortid.at(-1)!, framtid: [x.na, ...x.framtid] } : x)),
    [],
  );
  const gjenta = useCallback(
    () => setH((x) => (x.framtid.length ? { fortid: [...x.fortid, x.na], na: x.framtid[0], framtid: x.framtid.slice(1) } : x)),
    [],
  );
  return { na: h.na, endre, rett, angre, gjenta, kanAngre: h.fortid.length > 0, kanGjenta: h.framtid.length > 0 };
}
