import { createApi } from "@spjelkdrift/api";

const ORG_KEY = "sd.org";

export const orgStore = {
  get: () => localStorage.getItem(ORG_KEY),
  set: (id: string) => localStorage.setItem(ORG_KEY, id),
  clear: () => localStorage.removeItem(ORG_KEY),
};

// Web-appen bruker HttpOnly-cookien fra serveren, så ingen token her.
export const api = createApi({ baseUrl: "", getOrgId: orgStore.get });
