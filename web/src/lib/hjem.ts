// Hvilke kort som vises på Hjem, og i hvilken rekkefølge. Valget lagres per bruker og bedrift på enheten.
// Kort som hører til en app bedriften ikke har, finnes ikke i listen.
import { useCallback, useState } from "react";
import type { Apper } from "./apper";

export interface HjemKort {
  id: string;
  navn: string;
  /** Appen kortet hører til; «felles» gjelder alle. */
  app: "sesong" | "felles";
  storrelse: "liten" | "stor";
  /** Bare for ledere. */
  leder?: boolean;
  /** Vises bare når bedriften har en av disse appene. */
  krever?: (keyof Apper)[];
}

// Rekkefølgen her er standard.
export const ALLE_KORT: HjemKort[] = [
  { id: "live", navn: "Live", app: "sesong", storrelse: "liten", leder: true },
  { id: "siste", navn: "Siste natt", app: "sesong", storrelse: "liten", leder: true },
  { id: "oppfolging", navn: "Må ryddes", app: "sesong", storrelse: "liten", leder: true },
  { id: "natt", navn: "Nattens ruter", app: "sesong", storrelse: "stor", leder: true },
  { id: "trenger", navn: "Trenger deg", app: "felles", storrelse: "stor", leder: true },
  { id: "verdi", navn: "Klart til å sende", app: "felles", storrelse: "stor", leder: true, krever: ["bygg", "penger"] },
];

/** Kortene bedriften og rollen har tilgang til, i standard rekkefølge. */
export function tilgjengeligeKort(apper: Apper, leder: boolean): HjemKort[] {
  return ALLE_KORT.filter((k) => (k.app !== "sesong" || apper.sesong) && (!k.krever || k.krever.some((a) => apper[a])) && (!k.leder || leder));
}

interface Lagret {
  skjult: string[];
  rekkefolge: string[];
}

const nokkel = (bruker: string, org: string) => `sd-hjem:${org}:${bruker}`;

function les(n: string): Lagret {
  try {
    const v = JSON.parse(localStorage.getItem(n) ?? "null") as Partial<Lagret> | null;
    return { skjult: Array.isArray(v?.skjult) ? v.skjult : [], rekkefolge: Array.isArray(v?.rekkefolge) ? v.rekkefolge : [] };
  } catch {
    return { skjult: [], rekkefolge: [] };
  }
}

/** Setter lagret rekkefølge først, nye kort sist i standard rekkefølge. Ukjente id-er forsvinner. */
export function ordnet(kort: HjemKort[], rekkefolge: string[]): HjemKort[] {
  const rang = (id: string) => {
    const i = rekkefolge.indexOf(id);
    return i < 0 ? rekkefolge.length + kort.findIndex((k) => k.id === id) : i;
  };
  return [...kort].sort((a, b) => rang(a.id) - rang(b.id));
}

export function useHjemKort(bruker: string, org: string, tilgjengelige: HjemKort[]) {
  const n = nokkel(bruker, org);
  const [lagret, setLagret] = useState<Lagret>(() => les(n));
  const skriv = useCallback(
    (ny: Lagret) => {
      setLagret(ny);
      try {
        localStorage.setItem(n, JSON.stringify(ny));
      } catch {
        // Lagring kan være sperret (privat modus). Valget gjelder da til siden lastes på nytt.
      }
    },
    [n],
  );
  const alle = ordnet(tilgjengelige, lagret.rekkefolge);
  const synlige = alle.filter((k) => !lagret.skjult.includes(k.id));
  return {
    alle,
    synlige,
    skjult: (id: string) => lagret.skjult.includes(id),
    vis: (id: string, paa: boolean) =>
      skriv({ ...lagret, skjult: paa ? lagret.skjult.filter((x) => x !== id) : [...lagret.skjult, id] }),
    flytt: (id: string, retning: -1 | 1) => {
      const ider = alle.map((k) => k.id);
      const i = ider.indexOf(id);
      const j = i + retning;
      if (i < 0 || j < 0 || j >= ider.length) return;
      [ider[i], ider[j]] = [ider[j], ider[i]];
      skriv({ ...lagret, rekkefolge: ider });
    },
    tilbakestill: () => skriv({ skjult: [], rekkefolge: [] }),
  };
}
