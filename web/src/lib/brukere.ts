// Medlemmer og invitasjoner i organisasjonen (bare driftsleder og administrator får lese dem), og kollegene med nummer.
import { api } from "./api";
import { krev } from "./drift";

export const medlemmerQuery = { queryKey: ["medlemmer"], retry: false, queryFn: () => krev(api.GET("/api/org/medlemmer")) };
export const invitasjonerQuery = { queryKey: ["invitasjoner"], retry: false, queryFn: () => krev(api.GET("/api/org/invitasjoner")) };

/** Kollegene med telefonnummer. Du er selv med, også når du ikke får se de andre. */
export const kollegerQuery = { queryKey: ["kolleger"], retry: false, queryFn: () => krev(api.GET("/api/org/kolleger")) };

export const lagreTelefon = (id: string, phone: string) =>
  krev(api.PUT("/api/org/medlemmer/{id}/telefon", { params: { path: { id } }, body: { phone: phone.trim() || null } }));
