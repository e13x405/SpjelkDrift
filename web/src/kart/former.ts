// Et område kan bestå av flere frittstående former, og hver form kan ha øyer som ikke skal brøytes.
// Rene funksjoner over GeoJSON. Én form lagres som Polygon og flere som MultiPolygon.
import type { Geometry, Position } from "geojson";
import { arealM2, punktIRing } from "../lib/geo";

/** En form: den ytre ringen først, så øyene. Ringene er åpne, uten gjentatt sluttpunkt. */
export type Form = Position[][];
/** Peker på én ring: `ring` 0 er formen selv, resten er øyene i den. */
export type Del = { form: number; ring: number };

const apne = (ringer: Position[][]): Form => ringer.map((r) => r.slice(0, -1));
const lukk = (form: Form) => form.map((r) => [...r, r[0]]);

export const erOmrade = (g: Geometry) => g.type === "Polygon" || g.type === "MultiPolygon";

export function formerAv(g: Geometry): Form[] {
  if (g.type === "Polygon") return [apne(g.coordinates)];
  if (g.type === "MultiPolygon") return g.coordinates.map(apne);
  return [];
}

export function geometriAvFormer(former: Form[]): Geometry {
  return former.length === 1
    ? { type: "Polygon", coordinates: lukk(former[0]) }
    : { type: "MultiPolygon", coordinates: former.map(lukk) };
}

export function arealAv(g: Geometry): number {
  return formerAv(g).reduce((sum, [ytre, ...oyer]) => sum + Math.max(0, arealM2(ytre) - oyer.reduce((a, o) => a + arealM2(o), 0)), 0);
}

export const antallOyer = (former: Form[]) => former.reduce((n, f) => n + f.length - 1, 0);

/** Ringen på plassen `del`, eller undefined når den ikke finnes lenger (for eksempel etter Angre). */
export const ringPa = (former: Form[], del: Del | null) => (del ? former[del.form]?.[del.ring] : undefined);

/** Alle ringene etter hverandre, og hvilken del hver av dem er. */
export const alleDeler = (former: Form[]): Del[] => former.flatMap((f, form) => f.map((_, ring) => ({ form, ring })));

export const byttRing = (former: Form[], del: Del, ny: Position[]): Form[] =>
  former.map((f, i) => (i === del.form ? f.map((r, j) => (j === del.ring ? ny : r)) : f));

/** Tar bort en øy, eller en hel form med øyene i den. */
export const utenDel = (former: Form[], del: Del): Form[] =>
  del.ring === 0 ? former.filter((_, i) => i !== del.form) : former.map((f, i) => (i === del.form ? f.filter((_, j) => j !== del.ring) : f));

/** Legger øya i formen den ligger mest inne i. Null når den ligger utenfor alle. */
export function medOy(former: Form[], oy: Position[]): Form[] | null {
  const inne = former.map(([ytre]) => oy.filter((p) => punktIRing(ytre, p)).length);
  const flest = Math.max(...inne);
  if (!(flest > 0)) return null;
  const i = inne.indexOf(flest);
  return former.map((f, j) => (j === i ? [...f, oy] : f));
}

/** Delen et trykk i kartet treffer. En form som ligger inne på en øy, går foran øya. */
export function delVed(former: Form[], p: Position): Del | null {
  let oy: Del | null = null;
  for (let form = former.length - 1; form >= 0; form--) {
    const [ytre, ...oyer] = former[form];
    const treff = oyer.findIndex((o) => punktIRing(o, p));
    if (treff >= 0) oy ??= { form, ring: treff + 1 };
    else if (punktIRing(ytre, p)) return { form, ring: 0 };
  }
  return oy;
}
