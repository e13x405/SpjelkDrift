// Henter kartfliser og regner ut flater utenom hovedtråden, så kartet aldri hakker mens flaten finnes.
import type { Position } from "geojson";
import { festTilKant, fyllFlate, lesKanter, type Kantbilde, type Ring } from "./flatekant";
import { kartverketFlis } from "./kartverket";

const Z = 18;
const FLIS = 256;
const VERDEN = FLIS * 2 ** Z;
/** Så mange fliser hentes til hver side for flisen som er trykket på. Er flaten større, prøves den neste. */
const SIDER = [2, 4];
/** Bredden (meter) på et hull i kantstreken som ikke slipper fyllet ut. Den smale prøves når den brede ikke gir noe. */
const SMALEST_M = [1.5, 0.6];
const SLINGRING_M = 0.8;
const MINSTE_OY_M2 = 4;
const MINSTE_M2 = 40;
const MAKS_M2 = 60_000;

export type Sporsmal = { nr: number; p: Position } & ({ hva: "flate" } | { hva: "fest"; meter: number });
export type Svar = { nr: number; flate?: Position[][] | null; punkt?: Position | null; feil?: true };

const fliser = new Map<string, Promise<Uint8Array>>();
const utsnitt = new Map<string, Promise<Kantbilde>>();

/** Beholder de siste `antall`, og prøver på nytt neste gang når noe feilet. */
function husk<T>(lager: Map<string, Promise<T>>, nokkel: string, antall: number, lag: () => Promise<T>): Promise<T> {
  const svar = lager.get(nokkel) ?? lag();
  lager.delete(nokkel);
  lager.set(nokkel, svar);
  svar.catch(() => lager.delete(nokkel));
  if (lager.size > antall) lager.delete(lager.keys().next().value!);
  return svar;
}

const flis = (x: number, y: number) =>
  husk(fliser, `${x}/${y}`, 250, async () => {
    const r = await fetch(kartverketFlis("topograatone", Z, x, y));
    if (!r.ok) throw new Error(`Flis ${r.status}`);
    const bilde = await createImageBitmap(await r.blob(), { colorSpaceConversion: "none" });
    const g = new OffscreenCanvas(FLIS, FLIS).getContext("2d", { willReadFrequently: true })!;
    g.drawImage(bilde, 0, 0, FLIS, FLIS);
    const { data } = g.getImageData(0, 0, FLIS, FLIS);
    return Uint8Array.from({ length: FLIS * FLIS }, (_, i) => Math.max(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]));
  });

const kanter = (fx: number, fy: number, side: number) =>
  husk(utsnitt, `${fx}/${fy}/${side}`, 4, async () => {
    const n = 2 * side + 1;
    const b = n * FLIS;
    const gra = new Uint8Array(b * b);
    await Promise.all(
      Array.from({ length: n * n }, async (_, i) => {
        const [u, v] = [i % n, Math.floor(i / n)];
        const f = await flis(fx - side + u, fy - side + v);
        for (let y = 0; y < FLIS; y++) gra.set(f.subarray(y * FLIS, (y + 1) * FLIS), (v * FLIS + y) * b + u * FLIS);
      }),
    );
    return lesKanter(gra, b, b);
  });

const tilPiksel = ([lon, lat]: Position) => {
  const s = Math.asinh(Math.tan((lat * Math.PI) / 180));
  return [((lon + 180) / 360) * VERDEN, ((1 - s / Math.PI) / 2) * VERDEN];
};
const fraPiksel = (x: number, y: number): Position => [
  (x / VERDEN) * 360 - 180,
  (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / VERDEN))) * 180) / Math.PI,
];

async function svar(q: Sporsmal): Promise<Omit<Svar, "nr">> {
  const [x, y] = tilPiksel(q.p);
  const [fx, fy] = [Math.floor(x / FLIS), Math.floor(y / FLIS)];
  const mpp = (40_075_017 * Math.cos((q.p[1] * Math.PI) / 180)) / VERDEN;
  for (const side of SIDER) {
    const [x0, y0] = [(fx - side) * FLIS, (fy - side) * FLIS];
    const k = await kanter(fx, fy, side);
    const [px, py] = [Math.floor(x - x0), Math.floor(y - y0)];
    if (q.hva === "fest") {
      const p = festTilKant(k, px, py, q.meter / mpp);
      return { punkt: p && fraPiksel(p[0] + x0, p[1] + y0) };
    }
    const m = { maks: MAKS_M2 / mpp ** 2, slingring: SLINGRING_M / mpp, minsteOy: MINSTE_OY_M2 / mpp ** 2 };
    let f = null as ReturnType<typeof fyllFlate>;
    for (const smalest of SMALEST_M) f ??= fyllFlate(k, px, py, { ...m, smalest: smalest / mpp });
    if (f === "stor") continue;
    if (!f) return { flate: null };
    const ring = (r: Ring) => r.map(([a, b]) => fraPiksel(a + x0, b + y0));
    const m2 = Math.abs(f.ytre.reduce((s, [a, b], i, r) => s + a * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * b, 0) / 2) * mpp ** 2;
    return { flate: m2 < MINSTE_M2 ? null : [ring(f.ytre), ...f.oyer.map(ring)] };
  }
  return { flate: null };
}

self.onmessage = (e: MessageEvent<Sporsmal>) => {
  const { nr } = e.data;
  svar(e.data).then(
    (s) => self.postMessage({ nr, ...s } satisfies Svar),
    () => self.postMessage({ nr, feil: true } satisfies Svar),
  );
};
