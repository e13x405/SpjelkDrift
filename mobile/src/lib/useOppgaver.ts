// Oppgavelisten fra telefonen, oppdatert når køen eller mellomlageret endrer seg.
import { useCallback, useEffect, useState } from "react";
import { hentOppgaver, lokaleOppgaver, type Oppgave } from "./kjerne";
import { vedEndring } from "./lager";
import { useSession } from "./session";

export function useOppgaver() {
  // Hentes på nytt når brukeren bytter bedrift.
  const { orgId } = useSession();
  const [oppgaver, setOppgaver] = useState<Oppgave[]>([]);
  const [laster, setLaster] = useState(false);

  const les = useCallback(() => void lokaleOppgaver().then(setOppgaver).catch(() => {}), []);

  const oppfrisk = useCallback(async () => {
    setLaster(true);
    try {
      await hentOppgaver();
    } catch {
      // Feil fra serveren: vis det som ligger på telefonen.
    } finally {
      setLaster(false);
      les();
    }
  }, [les]);

  useEffect(() => {
    les();
    void oppfrisk();
    return vedEndring(les);
  }, [les, oppfrisk, orgId]);

  return { oppgaver, laster, oppfrisk };
}

/** «I dag», «i morgen», «3 dager over frist» eller datoen. */
export function frist(dato: string | null | undefined): { tekst: string; over: boolean } | null {
  if (!dato) return null;
  const idag = new Date();
  idag.setHours(0, 0, 0, 0);
  const d = new Date(`${dato}T00:00:00`);
  const dager = Math.round((d.getTime() - idag.getTime()) / 86_400_000);
  if (dager === 0) return { tekst: "I dag", over: false };
  if (dager === 1) return { tekst: "I morgen", over: false };
  if (dager < 0) return { tekst: `${-dager} ${dager === -1 ? "dag" : "dager"} over frist`, over: true };
  return { tekst: d.toLocaleDateString("nb-NO", { weekday: "short", day: "numeric", month: "short" }), over: false };
}
