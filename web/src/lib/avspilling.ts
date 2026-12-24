// Avspilling av en brøyting i kartet. Serveren gir sporet uten klokkeslett, men vi vet når bilen kom til og forlot hvert
// sted. Mellom stedene regner vi med jevn fart, så bilen er på riktig sted til riktig tid der det betyr noe.
import type { Geometry, Position } from "geojson";
import { avstandM } from "./geo";
import type { Tur } from "./typer";

export interface Bilspor {
  id: string;
  navn: string;
  punkter: Position[];
  /** Når bilen var i hvert punkt (ms). Stigende. */
  tider: number[];
}

/** Nok til at veien synes, og lite nok til at mange biler kan tegnes mange ganger i sekundet. */
const MAKS_PUNKTER = 400;
/** Så nær stedet regnes bilen som framme. */
const FRAMME_M = 60;

export function lagBilspor(tur: Tur, geometri: Geometry | null | undefined): Bilspor | null {
  const alle: Position[] = geometri?.type === "LineString" ? geometri.coordinates : geometri?.type === "MultiLineString" ? geometri.coordinates.flat() : [];
  if (alle.length < 2 || !tur.ended_at) return null;
  const hopp = Math.ceil(alle.length / MAKS_PUNKTER);
  const punkter = alle.filter((_, i) => i % hopp === 0 || i === alle.length - 1);
  const meter = [0];
  for (let i = 1; i < punkter.length; i++) meter.push(meter[i - 1]! + avstandM(punkter[i - 1]!, punkter[i]!));

  // Punktene der vi kjenner klokkeslettet.
  const slutt = Date.parse(tur.ended_at);
  const faste = [{ i: 0, tid: Date.parse(tur.started_at) }];
  const besok = tur.stops.filter((s) => s.arrived_at).sort((a, b) => a.arrived_at!.localeCompare(b.arrived_at!));
  for (const s of besok) {
    const sist = faste.at(-1)!;
    const avstander = punkter.slice(sist.i).map((p) => avstandM(p, [s.lon, s.lat]));
    const naermest = Math.min(...avstander);
    // Bilen kan komme forbi igjen senere, så det er første gang den er framme som gjelder.
    const i = sist.i + avstander.findIndex((m) => m <= Math.max(naermest, Math.min(FRAMME_M, naermest * 1.5)));
    const inn = Date.parse(s.arrived_at!);
    if (inn >= sist.tid && inn <= slutt) faste.push({ i, tid: inn });
    const ut = s.left_at ? Date.parse(s.left_at) : 0;
    if (ut >= faste.at(-1)!.tid && ut <= slutt) faste.push({ i, tid: ut });
  }
  faste.push({ i: punkter.length - 1, tid: slutt });

  const tider = punkter.map(() => 0);
  for (let k = 1; k < faste.length; k++) {
    const a = faste[k - 1]!;
    const b = faste[k]!;
    const lengde = meter[b.i]! - meter[a.i]!;
    for (let i = a.i; i <= b.i; i++) {
      const tid = a.tid + (lengde > 0 ? (meter[i]! - meter[a.i]!) / lengde : 1) * (b.tid - a.tid);
      // Står bilen stille på punktet, er det når den kjører videre som teller for resten av sporet.
      tider[i] = Math.max(tider[i]!, tid);
    }
  }
  return { id: tur.id, navn: tur.user_name, punkter, tider };
}

/** Sporet fram til `tid`, med bilen i siste punkt. Null før turen har startet. */
export function sporTil(b: Bilspor, tid: number): Position[] | null {
  if (tid < b.tider[0]!) return null;
  const neste = b.tider.findIndex((t) => t > tid);
  if (neste < 0) return b.punkter;
  const [p, q] = [b.punkter[neste - 1]!, b.punkter[neste]!];
  const andel = (tid - b.tider[neste - 1]!) / (b.tider[neste]! - b.tider[neste - 1]!);
  return [...b.punkter.slice(0, neste), [p[0]! + (q[0]! - p[0]!) * andel, p[1]! + (q[1]! - p[1]!) * andel]];
}
