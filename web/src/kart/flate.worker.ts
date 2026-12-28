// Regner ut flaten av det som er tegnet i kartet, utenom hovedtråden, så kartet aldri hakker.
import type { Position } from "geojson";
import { punktIRing } from "../lib/geo";
import { Flatemaler, naermesteKant, type Xy } from "./flatemaler";
import type { Form } from "./former";
import { lesGrunn } from "./grunn";
import { forenkleLinje, omriss, ringareal, type Ring } from "./omriss";
import { FLIS, fraPiksler, hentFlis, husk, iPiksler, mppPa } from "./utmfliser";
import { fraUtm33, tilUtm33 } from "./utm33";

export type Sporsmal =
  | { hva: "ring"; p: Position[] }
  | { hva: "mal"; p: Position[]; r: number }
  | { hva: "fest"; p: Position[]; meter: number }
  | { hva: "varm"; p: Position[] };
export type Svar = { nr: number; former?: Form[]; punkt?: Position | null; feil?: true };

/** Det fineste kartet. En veldig stor flate leses i et grovere, så den ikke blir for tung. */
const [FIN_Z, GROVEST_Z] = [17, 14];
const MAKS_PX = 2600;
/** Luft (piksler) rundt det som er tegnet, så kantene like utenfor blir lest riktig. */
const LUFT = 48;
const SLINGRING_M = 0.4;

const fliser = new Map<string, Promise<Uint8ClampedArray>>();
const flis = (z: number, x: number, y: number) => husk(fliser, `${z}/${x}/${y}`, 160, () => hentFlis("topo", z, x, y));

/** Et rektangel av kartet i piksler, lest til asfalt, bygg og resten. Null uten dekning. */
async function grunnI(z: number, x0: number, y0: number, b: number, h: number): Promise<Uint8Array | null> {
  const rgba = new Uint8ClampedArray(b * h * 4);
  const [fx, fy] = [Math.floor(x0 / FLIS), Math.floor(y0 / FLIS)];
  const nx = Math.floor((x0 + b - 1) / FLIS) - fx + 1;
  const ny = Math.floor((y0 + h - 1) / FLIS) - fy + 1;
  try {
    await Promise.all(
      Array.from({ length: nx * ny }, async (_, i) => {
        const [u, v] = [fx + (i % nx), fy + Math.floor(i / nx)];
        const f = await flis(z, u, v);
        const [venstre, hoyre] = [Math.max(x0, u * FLIS), Math.min(x0 + b, (u + 1) * FLIS)];
        for (let y = Math.max(y0, v * FLIS); y < Math.min(y0 + h, (v + 1) * FLIS); y++) {
          const fra = ((y - v * FLIS) * FLIS + venstre - u * FLIS) * 4;
          rgba.set(f.subarray(fra, fra + (hoyre - venstre) * 4), ((y - y0) * b + venstre - x0) * 4);
        }
      }),
    );
  } catch {
    return null;
  }
  return lesGrunn(rgba, b, h, mppPa(z));
}

/** Rektangelet rundt punktene, i det fineste kartet som ikke blir for stort. */
function utsnitt(p: Position[], luftM: number) {
  const utm = p.map(tilUtm33);
  for (let z = FIN_Z; ; z--) {
    const xy = utm.map((q) => iPiksler(q, z));
    const luft = LUFT + luftM / mppPa(z);
    const x0 = Math.floor(Math.min(...xy.map((q) => q[0])) - luft);
    const y0 = Math.floor(Math.min(...xy.map((q) => q[1])) - luft);
    const b = Math.ceil(Math.max(...xy.map((q) => q[0])) + luft) - x0;
    const h = Math.ceil(Math.max(...xy.map((q) => q[1])) + luft) - y0;
    if (Math.max(b, h) <= MAKS_PX || z === GROVEST_Z) return { z, x0, y0, b, h, xy: xy.map(([x, y]): Xy => [x - x0, y - y0]) };
  }
}

/** Ringene rundt det malte, forenklet, med hvert hull hos formen det ligger i. I piksler. */
function former(malt: Uint8Array, b: number, h: number, tol: number): Ring[][] {
  const ringer = omriss(malt, b, h).map(({ ring }) => {
    const r = ring.map((q): [number, number] => [q[0], q[1]]);
    return { r: forenkleLinje([...r, r[0]], tol).slice(0, -1), a: ringareal(r) };
  });
  const brukbare = ringer.filter((x) => x.r.length >= 3);
  const ytre = brukbare.filter((x) => x.a > 0).sort((p, q) => p.a - q.a);
  const ut = ytre.map((x) => [x.r]);
  for (const hull of brukbare.filter((x) => x.a < 0)) {
    const i = ytre.findIndex((x) => x.a > -hull.a && punktIRing(x.r, hull.r[0]));
    if (i >= 0) ut[i].push(hull.r);
  }
  return ut.reverse();
}

async function tegnet(q: Sporsmal & { hva: "ring" | "mal" }): Promise<Form[]> {
  const u = utsnitt(q.p, q.hva === "mal" ? q.r : 0);
  const mpp = mppPa(u.z);
  const maler = new Flatemaler(await grunnI(u.z, u.x0, u.y0, u.b, u.h), u.b, u.h, mpp);
  if (q.hva === "ring") maler.ring(u.xy);
  else u.xy.forEach((p, i) => (i || u.xy.length === 1) && maler.mal(u.xy[Math.max(0, i - 1)], p, q.r / mpp));
  maler.ferdig();
  return former(maler.malt, u.b, u.h, SLINGRING_M / mpp).map((f) => f.map((r) => r.map(([x, y]) => fraUtm33(...fraPiksler([x + u.x0, y + u.y0], u.z)))));
}

/** Nærmeste kant eller hjørne i kartet, eller null. */
async function fest(q: Sporsmal & { hva: "fest" }): Promise<Position | null> {
  const u = utsnitt(q.p, q.meter);
  const grunn = await grunnI(u.z, u.x0, u.y0, u.b, u.h);
  const t = grunn && naermesteKant(grunn, u.b, u.h, u.xy[0], q.meter / mppPa(u.z));
  return t && fraUtm33(...fraPiksler([t[0] + u.x0, t[1] + u.y0], u.z));
}

/** Henter flisene rundt på forhånd, så den første streken går fort. */
async function varm(p: Position) {
  const [x, y] = iPiksler(tilUtm33(p), FIN_Z).map((v) => Math.floor(v / FLIS));
  await Promise.all(Array.from({ length: 25 }, (_, i) => flis(FIN_Z, x - 2 + (i % 5), y - 2 + Math.floor(i / 5))));
}

self.onmessage = (e: MessageEvent<Sporsmal & { nr: number }>) => {
  const q = e.data;
  const gi = (s: Omit<Svar, "nr">) => self.postMessage({ nr: q.nr, ...s } satisfies Svar);
  const svar: Promise<Omit<Svar, "nr">> =
    q.hva === "fest" ? fest(q).then((punkt) => ({ punkt }))
    : q.hva === "varm" ? varm(q.p[0]).then(() => ({}))
    : tegnet(q).then((former) => ({ former }));
  svar.then(gi, () => gi({ feil: true }));
};
