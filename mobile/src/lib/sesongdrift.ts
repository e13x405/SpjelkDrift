// Kall mot sesongdrift-API-et (turer, GPS-punkter, steder og ruter).
//
// MIDLERTIDIG: Serveren for turer bygges parallelt. Typene under følger den avtalte kontrakten
// (/mnt/project-files/sesongdrift/api-kontrakt.md). Når endepunktene ligger i openapi.json og
// `pnpm api:gen` er kjørt, byttes de ut med `Schemas[...]` fra @spjelkdrift/api og kallene med `api`.
import { baseUrl, hentLegitimasjon } from "./session";

export type StedType = "vei" | "parkering" | "naering" | "privat" | "annet";
export type StoppStatus = "venter" | "besokt" | "ferdig" | "hoppet_over";

export type Sted = {
  id: string;
  name: string;
  kind: StedType;
  address: string | null;
  lat: number;
  lon: number;
  radius_m: number | null;
  customer_name: string | null;
};

export type Rute = { id: string; name: string; site_ids: string[] };

export type Stopp = {
  site_id: string;
  name: string;
  kind: StedType;
  address: string | null;
  lat: number;
  lon: number;
  status: StoppStatus;
  arrived_at: string | null;
  left_at: string | null;
};

export type Tur = {
  id: string;
  route_id: string | null;
  route_name: string | null;
  started_at: string;
  ended_at: string | null;
};

export type TurDetalj = Tur & { stops: Stopp[] };

export type Punkt = {
  t: string;
  lat: number;
  lon: number;
  accuracy_m?: number | null;
  speed_mps?: number | null;
  heading?: number | null;
};

/** Kallet nådde ikke serveren (ingen dekning, tidsavbrudd). Prøv igjen senere. */
export class IkkeKontakt extends Error {}

/** Serveren svarte med en feil. `status` sier hva slags. */
export class ApiFeil extends Error {
  constructor(
    readonly status: number,
    melding: string,
  ) {
    super(melding);
  }
}

const TIDSAVBRUDD_MS = 20_000;

async function kall<T>(metode: string, sti: string, body?: unknown): Promise<T> {
  const leg = await hentLegitimasjon();
  if (!leg) throw new ApiFeil(401, "Ikke logget inn");
  const kontroll = new AbortController();
  const timer = setTimeout(() => kontroll.abort(), TIDSAVBRUDD_MS);
  let svar: Response;
  try {
    svar = await fetch(baseUrl + sti, {
      method: metode,
      headers: {
        Authorization: `Bearer ${leg.token}`,
        "x-org-id": leg.orgId,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: kontroll.signal,
    });
  } catch {
    throw new IkkeKontakt("Ingen kontakt med serveren");
  } finally {
    clearTimeout(timer);
  }
  if (!svar.ok) {
    const tekst = await svar.json().then((j: { message?: string }) => j.message).catch(() => undefined);
    throw new ApiFeil(svar.status, tekst ?? `Feil fra serveren (${svar.status})`);
  }
  return (await svar.json()) as T;
}

export const sesongdrift = {
  steder: () => kall<Sted[]>("GET", "/api/steder"),
  ruter: () => kall<Rute[]>("GET", "/api/sesongdrift/ruter"),
  aktivTur: () => kall<TurDetalj | null>("GET", "/api/sesongdrift/turer/aktiv"),
  startTur: (b: { id: string; started_at: string; route_id: string | null }) =>
    kall<Tur>("POST", "/api/sesongdrift/turer", b),
  hentTur: (id: string) => kall<TurDetalj>("GET", `/api/sesongdrift/turer/${id}`),
  sendPunkter: (id: string, points: Punkt[]) =>
    kall<{ received: number; stops: Stopp[] }>("POST", `/api/sesongdrift/turer/${id}/punkter`, { points }),
  avsluttTur: (id: string, ended_at: string) =>
    kall<Tur>("POST", `/api/sesongdrift/turer/${id}/avslutt`, { ended_at }),
  settStatus: (id: string, siteId: string, status: "ferdig" | "hoppet_over" | null) =>
    kall<Stopp>("PUT", `/api/sesongdrift/turer/${id}/steder/${siteId}`, { status }),
};
