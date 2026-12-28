// Spør arbeidstråden om flaten av det som er tegnet. Uten svar gjelder streken akkurat slik den er.
import type { Position } from "geojson";
import type { Sporsmal, Svar } from "./flate.worker";
import type { Form } from "./former";

const VENT_MS = 10_000;
let trad: Worker | null = null;
let nr = 0;
const venter = new Map<number, (s: Svar) => void>();

function spor(q: Sporsmal): Promise<Svar> {
  if (!trad) {
    trad = new Worker(new URL("./flate.worker.ts", import.meta.url), { type: "module" });
    trad.onmessage = (e: MessageEvent<Svar>) => venter.get(e.data.nr)?.(e.data);
    trad.onerror = () => venter.forEach((svar, n) => svar({ nr: n, feil: true }));
  }
  const dette = ++nr;
  return new Promise<Svar>((ferdig) => {
    const gi = (s: Svar) => {
      clearTimeout(klokke);
      venter.delete(dette);
      ferdig(s);
    };
    const klokke = setTimeout(() => gi({ nr: dette, feil: true }), VENT_MS);
    venter.set(dette, gi);
    trad!.postMessage({ ...q, nr: dette });
  });
}

/** Plassen innenfor en strek rundt noe. */
export const ringFlate = async (p: Position[]): Promise<Form[]> => (await spor({ hva: "ring", p })).former ?? [[p]];

/** Det en bred pensel med radius `r` meter har gått over. Null når den ikke lot seg regne ut. */
export const malFlate = async (p: Position[], r: number): Promise<Form[] | null> => (await spor({ hva: "mal", p, r })).former ?? null;

/** Nærmeste kant eller hjørne i kartet. Er det ingen der, er det punktet selv. */
export const festTil = async (p: Position, meter: number): Promise<Position> => (await spor({ hva: "fest", p: [p], meter })).punkt ?? p;

export const varmOpp = (p: Position) => void spor({ hva: "varm", p: [p] });
