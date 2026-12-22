// Hvilket kart sjåføren vil ha. Valget er felles for turen og stedet, og huskes på telefonen.
import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { lesNokkel, skrivMellomlager } from "./lager";

export type Kartlag = "kart" | "satellitt" | "graatone" | "flyfoto" | "apple";

/** Apples flyfoto følger med iPhone. Android har det ikke uten en nøkkel fra Google. */
export const HAR_SATELLITT = Platform.OS === "ios";

/** Et valg som er felles for alle skjermene og huskes på telefonen. Null til sjåføren har valgt selv. */
function lagValg<T>(nokkel: string) {
  let valgt: T | null = null;
  const lyttere = new Set<(v: T) => void>();
  const sett = (v: T) => {
    valgt = v;
    lyttere.forEach((f) => f(v));
    void skrivMellomlager(nokkel, v).catch(() => {});
  };
  return function useValg(): [T | null, (v: T) => void] {
    const [verdi, setVerdi] = useState<T | null>(valgt);
    useEffect(() => {
      const f = (v: T) => setVerdi(() => v);
      lyttere.add(f);
      if (valgt != null) f(valgt);
      else
        lesNokkel<T>(nokkel)
          .then((v) => {
            if (valgt != null || v == null) return;
            valgt = v;
            lyttere.forEach((l) => l(v));
          })
          .catch(() => {});
      return () => void lyttere.delete(f);
    }, []);
    return [verdi, sett];
  };
}

export const useKartvalg = lagValg<Kartlag>("kartlag");

const useMerkevalg = lagValg<boolean>("vis_merker");
/** Om merkene (kum, kant, snøplass) skal vises i kartet på turen. På til sjåføren skrur dem av. */
export function useVisMerker(): [boolean, (v: boolean) => void] {
  const [vis, sett] = useMerkevalg();
  return [vis ?? true, sett];
}
