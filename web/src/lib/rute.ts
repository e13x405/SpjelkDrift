// Regning på ruter: streken gjennom stedene, hvor et nytt sted passer inn, og hvilken rute som ligger nærmest.
import type { Geometry, Position } from "geojson";
import { avstandM, midtpunkt } from "./geo";
import type { Rute, RuteInn, Sted } from "./typer";
import { stedGeometri } from "../routes/steder/felles";

export type Stedkart = ReadonlyMap<string, Sted>;

export const stedPunkt = (s: Sted | undefined) => (s ? midtpunkt(stedGeometri(s)) : null);

/** Der bilen kommer inn på og ut av et steg. For et sted er det samme punkt, for en vei er det endene. */
interface Ledd {
  steg: number;
  inn: Position;
  ut: Position;
}

function ledd(r: Rute, steder: Stedkart): Ledd[] {
  return r.steps.flatMap((st, steg): Ledd[] => {
    if (st.kind === "sted") {
      const p = stedPunkt(steder.get(r.site_ids[st.index]));
      return p ? [{ steg, inn: p, ut: p }] : [];
    }
    const g = r.roads[st.index]?.geometry as Geometry | undefined;
    if (g?.type === "LineString" && g.coordinates.length > 0) return [{ steg, inn: g.coordinates[0], ut: g.coordinates.at(-1)! }];
    const p = midtpunkt(g ?? null);
    return p ? [{ steg, inn: p, ut: p }] : [];
  });
}

/** Strekkene mellom stegene i kjørerekkefølge. */
export function strekk(r: Rute, steder: Stedkart): [Position, Position][] {
  const l = ledd(r, steder);
  return l.slice(1).map((x, i) => [l[i].ut, x.inn]);
}

/** Avstand til det nærmeste på ruta, eller null når ruta er tom. */
export function avstandTil(r: Rute, p: Position, steder: Stedkart): number | null {
  const l = ledd(r, steder);
  return l.length ? Math.min(...l.map((x) => Math.min(avstandM(p, x.inn), avstandM(p, x.ut)))) : null;
}

/** Rutene med den nærmeste først. Ruter uten steder står sist. */
export function naermesteRuter(ruter: Rute[], p: Position | null, steder: Stedkart): { rute: Rute; meter: number | null }[] {
  return ruter
    .map((rute) => ({ rute, meter: p && avstandTil(rute, p, steder) }))
    .sort((a, b) => (a.meter ?? Infinity) - (b.meter ?? Infinity));
}

/**
 * Setter stedet inn der det gir minst omvei. Det første stedet står, for lederen har valgt hvor ruta starter.
 * `nummer` er plassen blant stedene.
 */
export function leggInn(r: Rute, stedId: string, steder: Stedkart): { body: RuteInn; nummer: number } {
  const p = stedPunkt(steder.get(stedId));
  const l = ledd(r, steder);
  let plass = r.steps.length;
  if (p && l.length > 0) {
    let best = avstandM(l.at(-1)!.ut, p);
    for (let i = 0; i + 1 < l.length; i++) {
      const omvei = avstandM(l[i].ut, p) + avstandM(p, l[i + 1].inn) - avstandM(l[i].ut, l[i + 1].inn);
      if (omvei < best) {
        best = omvei;
        plass = l[i].steg + 1;
      }
    }
  }
  const steps = [...r.steps.slice(0, plass), { kind: "sted" as const, index: r.site_ids.length }, ...r.steps.slice(plass)];
  return {
    body: { name: r.name, site_ids: [...r.site_ids, stedId], steps },
    nummer: r.steps.slice(0, plass).filter((s) => s.kind === "sted").length + 1,
  };
}

/** Setter stedet rett etter et annet som alt står på ruta, som når en plass deles i to. */
export function leggEtter(r: Rute, etterId: string, stedId: string): RuteInn {
  const i = r.site_ids.indexOf(etterId);
  const plass = r.steps.findIndex((s) => s.kind === "sted" && s.index === i) + 1 || r.steps.length;
  const steps = [...r.steps.slice(0, plass), { kind: "sted" as const, index: r.site_ids.length }, ...r.steps.slice(plass)];
  return { name: r.name, site_ids: [...r.site_ids, stedId], steps };
}

export function taUt(r: Rute, stedId: string): RuteInn {
  const ut = r.site_ids.indexOf(stedId);
  return {
    name: r.name,
    site_ids: r.site_ids.filter((id) => id !== stedId),
    steps: r.steps.flatMap((s) => (s.kind !== "sted" || s.index < ut ? [s] : s.index === ut ? [] : [{ ...s, index: s.index - 1 }])),
  };
}
