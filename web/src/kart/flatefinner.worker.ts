// Henter kartfliser og regner ut flater utenom hovedtråden, så kartet aldri hakker mens flaten finnes.
import type { Position } from "geojson";
import { festTilKant, fyllFlate, lesKanter, type Kantbilde } from "./flatekant";
import type { Ring } from "./omriss";
import { FLIS, fraPiksler, hentFlis, husk, iPiksler, mppPa } from "./utmfliser";
import { fraUtm33, tilUtm33 } from "./utm33";

/**
 * Først finnes flaten i et stort og grovt bilde (33 cm per piksel). Så regnes den ut på nytt i det fineste kartet, men
 * bare i ruten der den ligger. Da er den nøyaktig uten at vi henter mange fliser.
 */
const GROV = { z: 16, side: 2 };
const FIN_Z = 17;
/** Luft (meter) rundt flaten i det fine bildet. */
const LUFT_M = 6;
/** Bredden (meter) på et hull i kantstreken som ikke slipper fyllet ut. Den smale prøves når den brede ikke gir noe. */
const SMALEST_M = [1.5, 0.6];
const SLINGRING_M = 0.45;
const MINSTE_OY_M2 = 4;
const MINSTE_M2 = 40;
const MAKS_M2 = 60_000;

export type Sporsmal = { nr: number; p: Position } & ({ hva: "flate" } | { hva: "fest"; meter: number });
/** `grov` betyr at en mer nøyaktig flate kommer rett etter. */
export type Svar = { nr: number; flate?: Position[][] | null; grov?: true; punkt?: Position | null; feil?: true };

const fliser = new Map<string, Promise<Uint8Array>>();
const utsnitt = new Map<string, Promise<Kantbilde>>();

const flis = (z: number, x: number, y: number) =>
  husk(fliser, `${z}/${x}/${y}`, 400, async () => {
    const data = await hentFlis("topograatone", z, x, y);
    return Uint8Array.from({ length: FLIS * FLIS }, (_, i) => Math.max(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]));
  });

interface Utsnitt {
  z: number;
  /** Første flis, og antall fliser bortover og nedover. */
  fx: number;
  fy: number;
  nx: number;
  ny: number;
}
const kanter = ({ z, fx, fy, nx, ny }: Utsnitt) =>
  husk(utsnitt, [z, fx, fy, nx, ny].join("/"), 6, async () => {
    const [b, h] = [nx * FLIS, ny * FLIS];
    const gra = new Uint8Array(b * h);
    await Promise.all(
      Array.from({ length: nx * ny }, async (_, i) => {
        const [u, v] = [i % nx, Math.floor(i / nx)];
        const f = await flis(z, fx + u, fy + v);
        for (let y = 0; y < FLIS; y++) gra.set(f.subarray(y * FLIS, (y + 1) * FLIS), (v * FLIS + y) * b + u * FLIS);
      }),
    );
    return lesKanter(gra, b, h);
  });

const rundt = (p: [number, number], z: number, side: number): Utsnitt => {
  const [x, y] = iPiksler(p, z);
  return { z, fx: Math.floor(x / FLIS) - side, fy: Math.floor(y / FLIS) - side, nx: 2 * side + 1, ny: 2 * side + 1 };
};

/** Ringene i UTM-meter. */
type Flate = [number, number][][];

async function flateI(u: Utsnitt, p: [number, number]): Promise<Flate | null> {
  const k = await kanter(u);
  const mpp = mppPa(u.z);
  const [x0, y0] = [u.fx * FLIS, u.fy * FLIS];
  const [x, y] = iPiksler(p, u.z);
  const m = { maks: MAKS_M2 / mpp ** 2, slingring: SLINGRING_M / mpp, minsteOy: MINSTE_OY_M2 / mpp ** 2 };
  for (const smalest of SMALEST_M) {
    const f = fyllFlate(k, Math.floor(x - x0), Math.floor(y - y0), { ...m, smalest: smalest / mpp });
    if (f === "stor") return null;
    if (!f) continue;
    if (arealAvRing(f.ytre) * mpp ** 2 < MINSTE_M2) return null;
    return [f.ytre, ...f.oyer].map((r: Ring) => r.map(([a, b]): [number, number] => fraPiksler([a + x0, b + y0], u.z)));
  }
  return null;
}
const arealAvRing = (r: [number, number][]) => Math.abs(r.reduce((s, [a, b], i) => s + a * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * b, 0) / 2);

const iGrader = (f: Flate) => f.map((r) => r.map(([ost, nord]) => fraUtm33(ost, nord)));

async function finnFlate(q: Sporsmal, gi: (s: Omit<Svar, "nr">) => void) {
  const p = tilUtm33(q.p);
  const grov = await flateI(rundt(p, GROV.z, GROV.side), p);
  if (!grov) return gi({ flate: null });
  gi({ flate: iGrader(grov), grov: true });
  const [ost, nord] = [grov[0].map((r) => r[0]), grov[0].map((r) => r[1])];
  const [ax, ay] = iPiksler([Math.min(...ost) - LUFT_M, Math.max(...nord) + LUFT_M], FIN_Z).map((v) => Math.floor(v / FLIS));
  const [bx, by] = iPiksler([Math.max(...ost) + LUFT_M, Math.min(...nord) - LUFT_M], FIN_Z).map((v) => Math.floor(v / FLIS));
  const fin = await flateI({ z: FIN_Z, fx: ax, fy: ay, nx: bx - ax + 1, ny: by - ay + 1 }, p).catch(() => null);
  gi({ flate: iGrader(fin ?? grov) });
}

async function fest(q: Sporsmal & { hva: "fest" }): Promise<Omit<Svar, "nr">> {
  const p = tilUtm33(q.p);
  const u = rundt(p, FIN_Z, 1);
  const mpp = mppPa(FIN_Z);
  const [x, y] = iPiksler(p, FIN_Z);
  const [x0, y0] = [u.fx * FLIS, u.fy * FLIS];
  const t = festTilKant(await kanter(u), Math.floor(x - x0), Math.floor(y - y0), q.meter / mpp);
  return { punkt: t && fraUtm33(...fraPiksler([t[0] + x0, t[1] + y0], FIN_Z)) };
}

self.onmessage = (e: MessageEvent<Sporsmal>) => {
  const q = e.data;
  const gi = (s: Omit<Svar, "nr">) => self.postMessage({ nr: q.nr, ...s } satisfies Svar);
  (q.hva === "flate" ? finnFlate(q, gi) : fest(q).then(gi)).catch(() => gi({ feil: true }));
};
