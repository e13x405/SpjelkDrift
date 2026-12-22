// Bedriftsprofil, logo, vilkårsmaler og signering av avtaledokumenter.
import { queryOptions } from "@tanstack/react-query";
import { api } from "./api";
import { krev } from "./drift";
import { linjeTekst } from "./tekst";
import type { Avtale } from "./typer";
import type { Schemas } from "@spjelkdrift/api";

export type Profil = Schemas["OrgProfile"];
export type Vilkarsmal = Schemas["TermTemplate"];
export type Signeringsstatus = Schemas["SigningStatus"];
export type Signatur = Schemas["Signature"];
export type OffentligSignering = Schemas["PublicSigning"];

export const profilQuery = queryOptions({
  queryKey: ["profil"],
  queryFn: () => krev(api.GET("/api/org/profil")),
});

export const lagreProfil = (body: Schemas["OrgProfileInput"]) => krev(api.PUT("/api/org/profil", { body }));

export const LOGO_TYPER = ["image/png", "image/jpeg", "image/svg+xml"];
export const LOGO_MAKS = 2 * 1024 * 1024;

/** Laster opp logoen som rå body. */
export function lastOppLogo(fil: File) {
  if (!LOGO_TYPER.includes(fil.type)) throw new Error("Logoen må være PNG, JPG eller SVG.");
  if (fil.size > LOGO_MAKS) throw new Error("Logoen er større enn 2 MB.");
  return krev(
    api.PUT("/api/org/logo", {
      body: fil as unknown as never,
      bodySerializer: (b: unknown) => b as BodyInit,
      headers: { "Content-Type": fil.type },
    }),
  );
}

export const slettLogo = () => krev(api.DELETE("/api/org/logo"));

/** Logoen som objekt-URL (kallet trenger X-Org-Id, så <img src> rett mot API-et går ikke). */
export const logoQuery = (versjon: string) =>
  queryOptions({
    queryKey: ["logo", versjon],
    queryFn: async () => {
      const { data, response } = await api.GET("/api/org/logo", { parseAs: "blob" });
      if (response.status === 404 || !data) return null;
      return URL.createObjectURL(data as Blob);
    },
    staleTime: Infinity,
  });

export const malerQuery = queryOptions({
  queryKey: ["vilkarsmaler"],
  queryFn: () => krev(api.GET("/api/sesongdrift/vilkarsmaler")),
});

export const forslagQuery = queryOptions({
  queryKey: ["vilkarsmaler", "forslag"],
  queryFn: () => krev(api.GET("/api/sesongdrift/vilkarsmaler/forslag")),
  staleTime: Infinity,
});

export const lagreMal = (id: string | null, body: Schemas["TermTemplateInput"]) =>
  id
    ? krev(api.PUT("/api/sesongdrift/vilkarsmaler/{id}", { params: { path: { id } }, body }))
    : krev(api.POST("/api/sesongdrift/vilkarsmaler", { body }));

export const slettMal = (id: string) => krev(api.DELETE("/api/sesongdrift/vilkarsmaler/{id}", { params: { path: { id } } }));

export const signeringQuery = (filId: string) =>
  queryOptions({
    queryKey: ["signering", filId],
    queryFn: () => krev(api.GET("/api/filer/{id}/signering", { params: { path: { id: filId } } })),
  });

export const signerSomBedrift = (filId: string, navn?: string) =>
  krev(api.POST("/api/filer/{id}/signer", { params: { path: { id: filId } }, body: { navn: navn?.trim() || null } }));

export const lagSigneringslenke = (filId: string) =>
  krev(api.POST("/api/filer/{id}/signeringslenke", { params: { path: { id: filId } } }));

export const stoppSigneringslenke = (filId: string) =>
  krev(api.DELETE("/api/filer/{id}/signeringslenke", { params: { path: { id: filId } } }));

/** Full lenke til kunden: serverens `url` hvis den vet adressen sin, ellers denne nettsiden. */
export const fullLenke = (l: Schemas["SigningLink"]) => l.url ?? `${window.location.origin}${l.path}`;

// Offentlig side for kunden (uten innlogging).
export const offentligQuery = (token: string) =>
  queryOptions({
    queryKey: ["offentlig-signering", token],
    queryFn: () => krev(api.GET("/api/signering/{token}", { params: { path: { token } } })),
    retry: false,
  });

export const signerSomKunde = (token: string, navn: string) =>
  krev(api.POST("/api/signering/{token}", { params: { path: { token } }, body: { navn: navn.trim(), godtar: true } }));

export const offentligPdfUrl = (token: string) => `/api/signering/${encodeURIComponent(token)}/pdf`;

export const partNavn = (party: string) => (party === "kunde" ? "Kunden" : "Bedriften");

export const tidspunkt = (iso: string) => new Date(iso).toLocaleString("nb-NO", { dateStyle: "medium", timeStyle: "short" });

const idag = () => new Date().toLocaleDateString("sv-SE");

/** Kundens avtaler som gjelder i dag (startet, ikke gått ut og ikke arkivert). */
export const gjeldendeAvtaler = (avtaler: Avtale[], kundeId: string): Avtale[] => {
  const d = idag();
  return avtaler.filter((a) => a.customer_id === kundeId && !a.archived && (!a.valid_from || a.valid_from <= d) && (!a.valid_to || a.valid_to >= d));
};

/** Hva som er avtalt, på én linje. For ett sted: bare prisene som gjelder der. */
export const avtaltTekst = (avtaler: Avtale[], stedId?: string): string | null =>
  avtaler
    .flatMap((a) => a.lines)
    .filter((l) => !stedId || !l.site_id || l.site_id === stedId)
    .map(linjeTekst)
    .join(" + ") || null;
