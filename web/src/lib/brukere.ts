// Medlemmer og invitasjoner i organisasjonen. Bare driftsleder og administrator får lese dem.
import { api } from "./api";
import { krev } from "./drift";

export const medlemmerQuery = { queryKey: ["medlemmer"], retry: false, queryFn: () => krev(api.GET("/api/org/medlemmer")) };
export const invitasjonerQuery = { queryKey: ["invitasjoner"], retry: false, queryFn: () => krev(api.GET("/api/org/invitasjoner")) };
