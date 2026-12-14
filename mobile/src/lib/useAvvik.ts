// Åpne avvik fra telefonen, oppdatert når køen eller mellomlageret endrer seg.
import { useCallback, useEffect, useState } from "react";
import { hentAvvik, lokaleAvvik, type Avvik } from "./kjerne";
import { vedEndring } from "./lager";
import { useSession } from "./session";

export function useAvvik() {
  // Hentes på nytt når brukeren bytter bedrift.
  const { orgId } = useSession();
  const [avvik, setAvvik] = useState<Avvik[]>([]);
  const [laster, setLaster] = useState(false);

  const les = useCallback(() => void lokaleAvvik().then(setAvvik).catch(() => {}), []);

  const oppfrisk = useCallback(async () => {
    setLaster(true);
    try {
      await hentAvvik();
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

  return { avvik, laster, oppfrisk };
}
