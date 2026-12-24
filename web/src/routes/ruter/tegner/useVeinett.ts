// Henter veiene rundt der man tegner, rute for rute, og setter dem sammen til ett veinett i nettleseren.
import { useQueryClient } from "@tanstack/react-query";
import type { LineString, Position } from "geojson";
import { useCallback, useMemo, useRef, useState } from "react";
import { veierIOmrade } from "../../../lib/drift";
import { Veinett } from "../../../kart/veinett";

// Omtrent 1,6 × 1,6 km. Godt under grensen serveren har for ett oppslag.
const LAT = 0.015;
const LON = 0.03;
/** Så mange ruter hentes høyst for ett strekk. Lengre strekk går til kjøreveien på serveren. */
const MAKS = 12;
/** Går det galt, prøver vi ikke den samme ruta igjen med en gang. */
const PAUSE_MS = 15_000;

/** Fortau og gangvei ligger tett på bilveien. De er bare med når man ber om det. */
const forGaende = (type: string | null | undefined) => /fortau|gang|gågate|sykkel|trapp/i.test(type ?? "");
const trapp = (type: string | null | undefined) => /trapp|ferje/i.test(type ?? "");

/** Så mange ruter hentes samtidig, så vi ikke overøser vegdatabanken når ruta er lang. */
const SAMTIDIG = 4;
let ledige = SAMTIDIG;
const ko: (() => void)[] = [];
async function iTur<T>(hent: () => Promise<T>): Promise<T> {
  if (ledige > 0) ledige--;
  else await new Promise<void>((r) => ko.push(r));
  try {
    return await hent();
  } finally {
    const neste = ko.shift();
    if (neste) neste();
    else ledige++;
  }
}

type Rute = "henter" | "klar" | number;

function ruterFor(punkter: Position[]): string[] {
  // Litt luft rundt, for veien kan gå en omvei gjennom naboruta.
  const [lon, lat] = [punkter.map((p) => p[0]), punkter.map((p) => p[1])];
  const x0 = Math.floor((Math.min(...lon) - 0.004) / LON);
  const x1 = Math.floor((Math.max(...lon) + 0.004) / LON);
  const y0 = Math.floor((Math.min(...lat) - 0.002) / LAT);
  const y1 = Math.floor((Math.max(...lat) + 0.002) / LAT);
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAKS) return [];
  const ut: string[] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) ut.push(`${x},${y}`);
  return ut;
}

export function useVeinett() {
  const qc = useQueryClient();
  const nett = useRef<{ bil: Veinett; alle: Veinett }>(null);
  nett.current ??= { bil: new Veinett(), alle: new Veinett() };
  const ruter = useRef(new Map<string, Rute>());
  // Endres når nye veier er på plass, så streker som venter regnes på nytt.
  const [versjon, setVersjon] = useState(0);
  const [henter, setHenter] = useState(0);
  const [feil, setFeil] = useState(false);

  const hent = useCallback(
    (punkter: Position[]) => {
      for (const k of ruterFor(punkter)) {
        const n = ruter.current.get(k);
        if (n === "henter" || n === "klar" || (typeof n === "number" && Date.now() - n < PAUSE_MS)) continue;
        ruter.current.set(k, "henter");
        setHenter((h) => h + 1);
        const [x, y] = k.split(",").map(Number);
        const [v, o, s, t] = [x * LON, (x + 1) * LON, y * LAT, (y + 1) * LAT];
        qc.fetchQuery({
          queryKey: ["veinett", k],
          queryFn: () => iTur(() => veierIOmrade([[v, s], [o, s], [o, t], [v, t]])),
          staleTime: Infinity,
          retry: false,
        })
          .then((svar) => {
            for (const r of svar.roads) {
              if (trapp(r.kind)) continue;
              const linje = (r.geometry as unknown as LineString).coordinates;
              nett.current!.alle.leggTil(linje);
              if (!forGaende(r.kind)) nett.current!.bil.leggTil(linje);
            }
            ruter.current.set(k, "klar");
            setFeil(false);
          })
          .catch(() => {
            ruter.current.set(k, Date.now());
            setFeil(true);
          })
          .finally(() => {
            setHenter((h) => h - 1);
            setVersjon((n) => n + 1);
          });
      }
    },
    [qc],
  );

  /** Er veiene rundt punktene hentet, eller er det ingen vits i å vente på dem? */
  const klar = useCallback((punkter: Position[]) => ruterFor(punkter).every((k) => ruter.current.get(k) !== "henter" && ruter.current.has(k)), []);

  return useMemo(
    () => ({ bil: nett.current!.bil, alle: nett.current!.alle, hent, klar, versjon, henter: henter > 0, feil }),
    [hent, klar, versjon, henter, feil],
  );
}
export type Nett = ReturnType<typeof useVeinett>;
