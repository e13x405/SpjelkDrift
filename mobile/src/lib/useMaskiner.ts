// Maskinene fra telefonen, oppdatert når køen eller mellomlageret endrer seg.
import { useCallback, useEffect, useState } from "react";
import { hentMaskiner, lokaleMaskiner, type Maskin } from "./kjerne";
import { vedEndring } from "./lager";
import { useSession } from "./session";

export function useMaskiner() {
  // Hentes på nytt når brukeren bytter bedrift.
  const { orgId } = useSession();
  const [maskiner, setMaskiner] = useState<Maskin[]>([]);
  const [laster, setLaster] = useState(false);

  const les = useCallback(() => void lokaleMaskiner().then(setMaskiner).catch(() => {}), []);

  const oppfrisk = useCallback(async () => {
    setLaster(true);
    try {
      await hentMaskiner();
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

  return { maskiner, laster, oppfrisk };
}
