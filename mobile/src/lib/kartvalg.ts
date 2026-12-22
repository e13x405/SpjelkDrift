// Hvilket kart sjåføren vil ha. Valget er felles for turen og stedet, og huskes på telefonen.
import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { lesNokkel, skrivMellomlager } from "./lager";

export type Kartlag = "kart" | "satellitt" | "graatone" | "flyfoto" | "apple";

/** Apples flyfoto følger med iPhone. Android har det ikke uten en nøkkel fra Google. */
export const HAR_SATELLITT = Platform.OS === "ios";

const NOKKEL = "kartlag";
let valgt: Kartlag | null = null;
const lyttere = new Set<(k: Kartlag) => void>();

/** Null til sjåføren har valgt selv. */
export function useKartvalg(): [Kartlag | null, (k: Kartlag) => void] {
  const [lag, setLag] = useState<Kartlag | null>(valgt);
  useEffect(() => {
    lyttere.add(setLag);
    if (valgt) setLag(valgt);
    else
      lesNokkel<Kartlag>(NOKKEL)
        .then((k) => {
          if (valgt || !k) return;
          valgt = k;
          lyttere.forEach((f) => f(k));
        })
        .catch(() => {});
    return () => void lyttere.delete(setLag);
  }, []);
  return [
    lag,
    (k) => {
      valgt = k;
      lyttere.forEach((f) => f(k));
      void skrivMellomlager(NOKKEL, k).catch(() => {});
    },
  ];
}
