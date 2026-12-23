// Profilbilder: hvem som har bilde, selve bildene, og opplasting. Resten vises med initialer.
import { queryOptions } from "@tanstack/react-query";
import { api } from "./api";
import { krev } from "./drift";

export const profilbilderQuery = queryOptions({
  queryKey: ["profilbilder"],
  queryFn: () => krev(api.GET("/api/org/profilbilder")),
  staleTime: 5 * 60_000,
  retry: false,
});

/** Bildet som objekt-URL (kallet trenger X-Org-Id). Versjonen er ny når bildet byttes. */
export const profilbildeQuery = (brukerId: string, versjon: string | undefined) =>
  queryOptions({
    queryKey: ["profilbilde", brukerId, versjon],
    enabled: !!versjon,
    queryFn: async () => {
      const { data, response } = await api.GET("/api/org/profilbilder/{user_id}", {
        params: { path: { user_id: brukerId }, query: { v: versjon } },
        parseAs: "blob",
      });
      if (!response.ok || !data) throw new Error("Fant ikke bildet");
      return URL.createObjectURL(data as Blob);
    },
    staleTime: Infinity,
    retry: false,
  });

const SIDE = 512;

/** Midten av bildet som en liten JPEG, så også store bilder og andre formater enn serveren leser, går raskt opp. */
async function kvadrat(fil: File): Promise<Blob> {
  const bilde = await createImageBitmap(fil).catch(() => null);
  if (!bilde) throw new Error("Klarte ikke å lese bildet. Prøv et JPEG- eller PNG-bilde.");
  const kant = Math.min(bilde.width, bilde.height);
  const lerret = document.createElement("canvas");
  lerret.width = lerret.height = Math.min(SIDE, kant);
  const tegn = lerret.getContext("2d")!;
  // JPEG har ikke gjennomsiktighet. Uten hvit bunn blir den svart.
  tegn.fillStyle = "white";
  tegn.fillRect(0, 0, lerret.width, lerret.height);
  tegn.imageSmoothingQuality = "high";
  tegn.drawImage(bilde, (bilde.width - kant) / 2, (bilde.height - kant) / 2, kant, kant, 0, 0, lerret.width, lerret.height);
  bilde.close();
  return new Promise((ok, feil) => lerret.toBlob((b) => (b ? ok(b) : feil(new Error("Klarte ikke å lese bildet."))), "image/jpeg", 0.9));
}

export async function lastOppProfilbilde(brukerId: string, fil: File) {
  const blob = await kvadrat(fil);
  return krev(
    api.PUT("/api/org/profilbilder/{user_id}", {
      params: { path: { user_id: brukerId } },
      // Serveren tar bildet som rå bytes, som typene beskriver som tall.
      body: blob as unknown as number[],
      bodySerializer: (b) => b as unknown as BodyInit,
      headers: { "Content-Type": "image/jpeg" },
    }),
  );
}

export const slettProfilbilde = (brukerId: string) => krev(api.DELETE("/api/org/profilbilder/{user_id}", { params: { path: { user_id: brukerId } } }));
