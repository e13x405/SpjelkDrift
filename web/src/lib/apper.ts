// Hvilke «apper» bedriften har kjøpt. Det som hører til en app som ikke er kjøpt, skjules overalt,
// også på Hjem, i hurtigsøket og på stedet. Før bedriften er lest vises ingenting ekstra.
import { useQuery } from "@tanstack/react-query";
import { appRoute } from "../router";
import { orgQuery } from "./queries";

export interface Apper {
  /** Sesong (brøyting): modulen sesongdrift. */
  sesong: boolean;
  bygg: boolean;
  penger: boolean;
  mannskap: boolean;
}

export function appeneFra(moduler: { module: string; enabled: boolean }[] | undefined): Apper {
  const pa = (m: string) => !!moduler?.some((x) => x.module === m && x.enabled);
  return { sesong: pa("sesongdrift"), bygg: pa("bygg"), penger: pa("penger"), mannskap: pa("mannskap") };
}

export function useApper(): Apper {
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  return appeneFra(org.data?.modules);
}

/** Modulene som gir egne paneler på stedet, og som hører til appen Bygg. */
export function useByggtillegg() {
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const har = (m: string) => appeneFra(org.data?.modules).bygg && !!org.data?.modules.some((x) => x.module === m && x.enabled);
  const t = { brannvern: har("brannvern"), vedlikehold: har("vedlikehold"), feilmelding: har("feilmelding") };
  return { ...t, noen: t.brannvern || t.vedlikehold || t.feilmelding };
}
