// Profilbilder: hvem i bedriften som har bilde, og opplasting av sitt eget. Listen huskes på telefonen.
import type { Schemas } from "@spjelkdrift/api";
import { File } from "expo-file-system";
import { skrivMellomlager } from "./lager";
import { lesTilstand, settTilstand } from "./megLager";
import { api, baseUrl, hentLegitimasjon } from "./session";

const adresse = (brukerId: string) => `${baseUrl}/api/org/profilbilder/${brukerId}`;

function sett(bilder: Record<string, string>) {
  settTilstand({ bilder });
  void skrivMellomlager("profilbilder", bilder).catch(() => {});
}

/** Uten dekning beholdes det vi hadde. */
export async function hentProfilbilder() {
  const { data } = await api.GET("/api/org/profilbilder").catch(() => ({ data: undefined }));
  if (data) sett(Object.fromEntries(data.map((b) => [b.user_id, b.version])));
}

/** Kilden til <Image>. Versjonen i adressen gjør at et nytt bilde ikke blandes med det gamle i mellomlageret. */
export async function bildekilde(brukerId: string, versjon: string) {
  const leg = await hentLegitimasjon();
  if (!leg) return null;
  return { uri: `${adresse(brukerId)}?v=${versjon}`, headers: { Authorization: `Bearer ${leg.token}`, "x-org-id": leg.orgId } };
}

const UTEN_KONTAKT = "Ingen kontakt med serveren. Prøv igjen når du har dekning.";

/** Sender bildet og rydder det bort fra telefonen. Gir en feilmelding, eller null når det gikk bra. */
export async function lagreProfilbilde(brukerId: string, sti: string): Promise<string | null> {
  const fil = new File(sti);
  try {
    const leg = await hentLegitimasjon();
    if (!leg) return "Du er ikke logget inn.";
    const svar = await fetch(adresse(brukerId), {
      method: "PUT",
      headers: { Authorization: `Bearer ${leg.token}`, "x-org-id": leg.orgId, "Content-Type": "image/jpeg" },
      body: fil,
    });
    const data = (await svar.json()) as Schemas["ProfilePhoto"] & { message?: string };
    if (!svar.ok) return data.message ?? `Feil fra serveren (${svar.status})`;
    sett({ ...lesTilstand().bilder, [brukerId]: data.version });
    return null;
  } catch {
    return UTEN_KONTAKT;
  } finally {
    if (fil.exists) fil.delete();
  }
}

export async function fjernProfilbilde(brukerId: string): Promise<string | null> {
  try {
    const { response, error } = await api.DELETE("/api/org/profilbilder/{user_id}", { params: { path: { user_id: brukerId } } });
    if (!response.ok) return error?.message ?? `Feil fra serveren (${response.status})`;
    const { [brukerId]: _, ...resten } = lesTilstand().bilder;
    sett(resten);
    return null;
  } catch {
    return UTEN_KONTAKT;
  }
}
