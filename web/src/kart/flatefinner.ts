// Spør arbeidstråden om flaten rundt et punkt. Uten dekning eller svar er flaten ukjent, og da tegner man selv.
import type { Position } from "geojson";
import type { Form } from "./former";
import type { Sporsmal, Svar } from "./flatefinner.worker";

type Utennr<T> = T extends unknown ? Omit<T, "nr"> : never;

const VENT_MS = 8000;
let trad: Worker | null = null;
let nr = 0;
const venter = new Map<number, (s: Svar) => void>();

function spor(q: Utennr<Sporsmal>, forelopig?: (s: Svar) => void): Promise<Svar> {
  if (!trad) {
    trad = new Worker(new URL("./flatefinner.worker.ts", import.meta.url), { type: "module" });
    trad.onmessage = (e: MessageEvent<Svar>) => venter.get(e.data.nr)?.(e.data);
    trad.onerror = () => venter.forEach((svar, n) => svar({ nr: n, feil: true }));
  }
  const dette = ++nr;
  return new Promise<Svar>((ferdig) => {
    let sist: Svar | null = null;
    const gi = (s: Svar) => {
      if (s.grov) {
        sist = s;
        return forelopig?.(s);
      }
      clearTimeout(klokke);
      venter.delete(dette);
      ferdig(s.feil && sist ? sist : s);
    };
    const klokke = setTimeout(() => gi({ nr: dette, feil: true }), VENT_MS);
    venter.set(dette, gi);
    trad!.postMessage({ ...q, nr: dette } as Sporsmal);
  });
}

/**
 * Flaten rundt punktet med øyene i, eller null når kartet ikke har noen tydelig kant rundt det. `forelopig` får en grovere
 * utgave så fort den er klar.
 */
export const finnFlate = async (p: Position, forelopig?: (f: Form) => void): Promise<Form | null> =>
  (await spor({ hva: "flate", p }, (s) => s.flate && forelopig?.(s.flate))).flate ?? null;

/** Nærmeste kant eller hjørne i kartet. Er det ingen der, er det punktet selv. */
export const festTil = async (p: Position, meter: number): Promise<Position> => (await spor({ hva: "fest", p, meter })).punkt ?? p;
