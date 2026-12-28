// Deler asfalten i et stort utsnitt av kartet i biter. Tar rundt et sekund, så det gjøres utenom hovedtråden.
import type { Position } from "geojson";
import { delIBiter, klasseAv, type Bit } from "./asfalt";
import { FLIS, fraPiksler, hentFlis, husk, mppPa } from "./utmfliser";
import { fraUtm33 } from "./utm33";

export interface Bitsporsmal {
  nr: number;
  z: number;
  /** Første flis, og antall fliser hver vei. */
  fx: number;
  fy: number;
  side: number;
}
/** Biten i lengde og bredde. */
export type Kartbit = Omit<Bit, "ringer" | "midt" | "punkter"> & { form: Position[][]; midt: Position; punkter: Position[] };
export type Bitsvar = { nr: number; biter?: Kartbit[] };

const fliser = new Map<string, Promise<Uint8Array>>();
const flis = (z: number, x: number, y: number) =>
  husk(fliser, `${z}/${x}/${y}`, 400, async () => {
    const d = await hentFlis("topo", z, x, y);
    return Uint8Array.from({ length: FLIS * FLIS }, (_, i) => klasseAv(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]));
  });

async function biter({ z, fx, fy, side }: Bitsporsmal): Promise<Kartbit[]> {
  const b = side * FLIS;
  const klasse = new Uint8Array(b * b);
  await Promise.all(
    Array.from({ length: side * side }, async (_, i) => {
      const [u, v] = [i % side, Math.floor(i / side)];
      const f = await flis(z, fx + u, fy + v);
      for (let y = 0; y < FLIS; y++) klasse.set(f.subarray(y * FLIS, (y + 1) * FLIS), (v * FLIS + y) * b + u * FLIS);
    }),
  );
  const grader = ([x, y]: [number, number]) => fraUtm33(...fraPiksler([x + fx * FLIS, y + fy * FLIS], z));
  return delIBiter(klasse, b, b, mppPa(z)).map(({ ringer, midt, punkter, ...resten }) => ({
    ...resten,
    form: ringer.map((r) => r.map(grader)),
    midt: grader(midt),
    punkter: punkter.map(grader),
  }));
}

self.onmessage = (e: MessageEvent<Bitsporsmal>) => {
  const gi = (biter?: Kartbit[]) => self.postMessage({ nr: e.data.nr, biter } satisfies Bitsvar);
  biter(e.data).then(gi, () => gi());
};
