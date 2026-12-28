// Bitene asfalten i kartet består av: plasser, veistykker og fortau. Uten dekning, eller der kommunen ikke har lagt inn
// asfalten, er det ingen biter, og da brukes fyllet i flatefinner.ts.
import type { Position } from "geojson";
import { avstandM, punktIRing } from "../lib/geo";
import type { Bitsporsmal, Bitsvar, Kartbit } from "./biter.worker";
import { arealAv, geometriAvFormer, type Form } from "./former";
import { tilUtm33 } from "./utm33";
import { FLIS, husk, iPiksler } from "./utmfliser";

export interface Bitt extends Omit<Kartbit, "naboer"> {
  naboer: () => Bitt[];
  m2: number;
  /** Vest, sør, øst og nord. */
  boks: [number, number, number, number];
}

/** Utsnittet er sju fliser hver vei, rundt 300 m, med punktet i den midterste. */
const SIDE = 7;
const FIN_Z = 17;
/** En stor plass kan gå ut av utsnittet. Da leses den i et kart som dekker dobbelt så mye. */
const GROV_Z = 16;

type Utsnitt = Omit<Bitsporsmal, "nr">;
interface Lest extends Utsnitt {
  biter: Bitt[];
}
let trad: Worker | null = null;
let nr = 0;
/** Tråden regner ut ett utsnitt om gangen. Det nyeste går foran, for det er der musa er, og de eldste droppes. */
const ko: { utsnitt: Utsnitt; ok: (s: Bitsvar) => void }[] = [];
const KO_MAKS = 3;
let arbeider = false;
let gi: ((s: Bitsvar) => void) | null = null;
const lager = new Map<string, Promise<Lest>>();
/** Det som er regnet ut, så musa får svar uten å vente. Nyeste først. */
let ferdig: Lest[] = [];

const flisVed = (p: Position, z: number) => iPiksler(tilUtm33(p), z).map((v) => v / FLIS);

async function arbeid() {
  if (arbeider) return;
  arbeider = true;
  while (ko.length) {
    const { utsnitt, ok } = ko.pop()!;
    const svar = new Promise<Bitsvar>((ferdig) => (gi = ferdig));
    trad!.postMessage({ ...utsnitt, nr: ++nr } satisfies Bitsporsmal);
    ok(await svar);
  }
  arbeider = false;
}

function regn(utsnitt: Utsnitt): Promise<Bitsvar> {
  trad ??= Object.assign(new Worker(new URL("./biter.worker.ts", import.meta.url), { type: "module" }), {
    onmessage: (e: MessageEvent<Bitsvar>) => gi?.(e.data),
    onerror: () => gi?.({ nr }),
  });
  return new Promise((ok) => {
    ko.push({ utsnitt, ok });
    if (ko.length > KO_MAKS) ko.shift()!.ok({ nr: 0 });
    void arbeid();
  });
}

function hent(p: Position, z: number): Promise<Lest> {
  const [fx, fy] = flisVed(p, z).map((v) => Math.floor(v) - (SIDE - 1) / 2);
  const utsnitt = { z, fx, fy, side: SIDE };
  return husk(lager, `${z}/${fx}/${fy}`, 12, async () => {
    const svar = await regn(utsnitt);
    if (!svar.biter) throw new Error("Fikk ikke hentet kartet");
    const biter: Bitt[] = svar.biter.map((b) => {
      const [lon, lat] = [b.form[0].map((q) => q[0]), b.form[0].map((q) => q[1])];
      return { ...b, m2: arealAv(geometriAvFormer([b.form])), boks: [Math.min(...lon), Math.min(...lat), Math.max(...lon), Math.max(...lat)], naboer: () => b.naboer.map((i) => biter[i]) };
    });
    const lest = { ...utsnitt, biter };
    ferdig = [lest, ...ferdig].slice(0, 12);
    return lest;
  });
}

const iBit = (b: Bitt, p: Position) =>
  p[0] >= b.boks[0] && p[1] >= b.boks[1] && p[0] <= b.boks[2] && p[1] <= b.boks[3] && punktIRing(b.form[0], p) && !b.form.slice(1).some((h) => punktIRing(h, p));

/** Biten i et utsnitt som er lest. `undefined` når punktet ligger utenfor, eller for nær kanten til at biten er hel. */
function iUtsnitt(u: Lest, p: Position): Bitt | null | undefined {
  const [x, y] = flisVed(p, u.z);
  const kant = Math.min(x - u.fx, y - u.fy, u.fx + SIDE - x, u.fy + SIDE - y);
  if (kant < 0.1) return undefined;
  const b = u.biter.find((b) => iBit(b, p)) ?? null;
  // En vei som går ut av bildet, er god nok når punktet ligger midt i, og det samme er en plass i det grove kartet.
  return b?.kuttet && ((b.slag === "plass" && u.z === FIN_Z) || kant < 2) ? undefined : b;
}
function lett(p: Position, z: number): Bitt | null | undefined {
  for (const u of ferdig) {
    const b = u.z === z ? iUtsnitt(u, p) : undefined;
    if (b !== undefined) return b;
  }
  return undefined;
}

/** Biten under punktet, når den er regnet ut fra før. `undefined` betyr at det ikke er klart ennå. */
export function kjentBit(p: Position): Bitt | null | undefined {
  const b = lett(p, FIN_Z);
  return b === undefined ? (lett(p, GROV_Z) ?? undefined) : b;
}

/** Bitene rundt punktet. Tom liste når kartet ikke har noen eller ikke lar seg hente. */
export async function biterVed(p: Position): Promise<Bitt[]> {
  const klar = ferdig.find((u) => {
    const [x, y] = flisVed(p, u.z);
    return u.z === FIN_Z && Math.min(x - u.fx, y - u.fy, u.fx + SIDE - x, u.fy + SIDE - y) > 2.5;
  });
  return (klar ?? (await hent(p, FIN_Z).catch(() => null)))?.biter ?? [];
}

/** Biten under punktet. */
export async function finnBit(p: Position): Promise<Bitt | null> {
  const kjent = kjentBit(p);
  if (kjent !== undefined) return kjent;
  const fin = await hent(p, FIN_Z).catch(() => null);
  if (!fin) return null;
  const b = iUtsnitt(fin, p);
  if (b !== undefined) return b;
  const grov = await hent(p, GROV_Z).catch(() => null);
  const treff = (u: Lest | null) => u?.biter.find((b) => iBit(b, p)) ?? null;
  return treff(grov) ?? treff(fin);
}

/** Er biten med på plassen? */
export const harBit = (former: Form[], b: Bitt) => former.some(([ytre, ...oyer]) => punktIRing(ytre, b.midt) && !oyer.some((o) => punktIRing(o, b.midt)));

/** Meter fra et punkt til den nærmeste kanten, eller 0 når det ligger inne på plassen. */
export function avstandTilFormer(former: Form[], p: Position): number {
  if (former.some(([ytre]) => punktIRing(ytre, p))) return 0;
  const k = Math.cos((p[1] * Math.PI) / 180);
  let best = Infinity;
  for (const [ytre] of former)
    for (let i = 0; i < ytre.length; i++) {
      const [a, b] = [ytre[i], ytre[(i + 1) % ytre.length]];
      const [vx, vy] = [(b[0] - a[0]) * k, b[1] - a[1]];
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * k * vx + (p[1] - a[1]) * vy) / (vx * vx + vy * vy || 1)));
      best = Math.min(best, avstandM(p, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]));
    }
  return best;
}

/** Ligger noe av formen så nær plassen at det naturlig hører til den? */
export const NAER_M = 25;
export const erNaer = (former: Form[], form: Form) => form[0].some((p) => avstandTilFormer(former, p) < NAER_M);
