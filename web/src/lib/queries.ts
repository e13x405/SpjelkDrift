import { queryOptions } from "@tanstack/react-query";
import { api } from "./api";

export const meQuery = queryOptions({
  queryKey: ["me"],
  queryFn: async () => {
    const { data, response } = await api.GET("/api/me");
    if (response.status === 401) return null;
    if (!data) throw new Error("Kunne ikke hente brukeren");
    return data;
  },
  staleTime: 60_000,
  // Alle sidebytter spør om brukeren. Uten dette ble svaret glemt etter fem minutter, og neste klikk måtte vente.
  gcTime: Infinity,
});

export const orgQuery = (orgId: string) =>
  queryOptions({
    queryKey: ["org", orgId],
    queryFn: async () => {
      const { data, error } = await api.GET("/api/org", {
        params: { header: { "x-org-id": orgId } },
      });
      if (!data) throw new Error(error?.message ?? "Kunne ikke hente organisasjonen");
      return data;
    },
  });
