import { createApi } from "@spjelkdrift/api";

const ORG_KEY = "sd.org";
const SUPPORT_KEY = "sd.support";

export const orgStore = {
  get: () => supportStore.get()?.orgId ?? localStorage.getItem(ORG_KEY),
  set: (id: string) => localStorage.setItem(ORG_KEY, id),
  clear: () => {
    localStorage.removeItem(ORG_KEY);
    supportStore.clear();
  },
};

/**
 * Support-modus: plattform-administratoren er inne hos en kunde som har gitt tilgang.
 * Ligger i sessionStorage, så den forsvinner når fanen lukkes. Lesing er standard;
 * «endre» må velges bevisst og sendes som egen header, som serveren sjekker mot kundens tilgang.
 */
export type SupportMode = { orgId: string; orgName: string; mode: "les" | "endre" };

export const supportStore = {
  get: (): SupportMode | null => {
    try {
      return JSON.parse(sessionStorage.getItem(SUPPORT_KEY) ?? "null");
    } catch {
      return null;
    }
  },
  set: (s: SupportMode) => sessionStorage.setItem(SUPPORT_KEY, JSON.stringify(s)),
  clear: () => sessionStorage.removeItem(SUPPORT_KEY),
};

// Web-appen bruker HttpOnly-cookien fra serveren, så ingen token her.
export const api = createApi({ baseUrl: "", getOrgId: orgStore.get });

api.use({
  onRequest({ request }) {
    if (supportStore.get()?.mode === "endre") request.headers.set("x-support-modus", "endre");
    return request;
  },
});
