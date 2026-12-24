// Kall mot sesongdrift-API-et (turer, GPS-punkter, steder og ruter), med typer generert fra serveren.
// Feil deles i to: IkkeKontakt (prøv igjen senere) og ApiFeil (serveren svarte med en feil).
import type { Adkomst, Schemas } from "@spjelkdrift/api";
import { meldKontakt } from "./kontakt";
import { api, hentLegitimasjon } from "./session";

export type Sted = Schemas["Site"];
export type Rute = Schemas["Route"];
/** `valgt` er satt av telefonen på steder sjåføren selv har hentet inn på turen. */
export type Stopp = Schemas["Stop"] & { valgt?: boolean };
export type StoppStatus = Schemas["StopStatus"];
export type Tur = Schemas["Trip"];
export type NyttPunkt = Schemas["SitePointInput"];
export type NyttSted = Schemas["NewStopInput"];
export type Hjelp = Schemas["Help"];
export type Kollega = Schemas["Colleague"];
export type Punkt = Schemas["GpsPoint"];
export type Markering = Schemas["VisitMark"];
export type Aktivitet = Schemas["TripActivity"];

/** Det sjåføren kan velge på turen, i den rekkefølgen knappene vises. */
export const AKTIVITETER: { verdi: Aktivitet; navn: string }[] = [
  { verdi: "broyting", navn: "Brøyting" },
  { verdi: "stroing", navn: "Strøing" },
  { verdi: "hovling", navn: "Høvling" },
  { verdi: "bortkjoring", navn: "Bortkjøring" },
  { verdi: "annet", navn: "Annet" },
];

export type Grunn = Schemas["SkipReason"];

/** Hvorfor et sted ble hoppet over. Frivillig, så det er få valg og ingen tekst å skrive. */
export const GRUNNER: { verdi: Grunn; navn: string }[] = [
  { verdi: "bil_i_veien", navn: "Bil i veien" },
  { verdi: "last_port", navn: "Låst port" },
  { verdi: "allerede_ryddet", navn: "Allerede ryddet" },
  { verdi: "ikke_behov", navn: "Ikke behov" },
];

export type Avvikstype = Schemas["PhotoKind"];
/** Hva bildet viser. Få valg og ingen tekst å skrive, for sjåføren har hansker på. */
export const AVVIKSTYPER: { verdi: Avvikstype; navn: string }[] = [
  { verdi: "skade", navn: "Skade" },
  { verdi: "bil_i_veien", navn: "Bil i veien" },
  { verdi: "hinder", navn: "Hinder" },
  { verdi: "annet", navn: "Annet" },
];
export const avvikNavn = (k: Avvikstype | null) => AVVIKSTYPER.find((t) => t.verdi === k && k !== "annet")?.navn ?? "Avvik";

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

/**
 * Er svaret endelig, så nye forsøk ikke hjelper? Utlogget, tidsavbrudd, feil klokke på telefonen og for mange kall
 * går over, og da skal det som ligger i køen bli liggende.
 */
export const erEndelig = (e: unknown): e is ApiFeil =>
  e instanceof ApiFeil && e.status >= 400 && e.status < 500 && ![401, 408, 425, 429].includes(e.status);

const TIDSAVBRUDD_MS = 20_000;

type Svar<T> = { data?: T; error?: { message?: string }; response: Response };

type Felles = { signal: AbortSignal; header: { "x-org-id": string } };

export async function hent<T>(kall: (f: Felles) => Promise<Svar<T>>): Promise<T> {
  // Leses fra sikker lagring hvis appen ble vekket i bakgrunnen av GPS-oppgaven.
  const leg = await hentLegitimasjon();
  if (!leg) throw new ApiFeil(401, "Ikke logget inn");
  const kontroll = new AbortController();
  const timer = setTimeout(() => kontroll.abort(), TIDSAVBRUDD_MS);
  const start = Date.now();
  let svar: Svar<T>;
  try {
    svar = await kall({ signal: kontroll.signal, header: { "x-org-id": leg.orgId } });
    meldKontakt(Date.now() - start);
  } catch {
    meldKontakt(null);
    throw new IkkeKontakt("Ingen kontakt med serveren");
  } finally {
    clearTimeout(timer);
  }
  if (!svar.response.ok || svar.data === undefined) {
    throw new ApiFeil(svar.response.status, svar.error?.message ?? `Feil fra serveren (${svar.response.status})`);
  }
  return svar.data;
}


export const sesongdrift = {
  steder: async () =>
    (await hent(({ signal, header }) => api.GET("/api/steder", { params: { header }, signal }))).filter((s) => !s.archived),
  /** Kode, kort og nummer per sted. Bare for dem som kjører eller leder. */
  adkomst: async (): Promise<Record<string, Adkomst>> => {
    const svar = await hent(({ signal, header }) => api.GET("/api/steder/portkoder", { params: { header }, signal }));
    return Object.fromEntries(svar.map((k) => [k.site_id, k]));
  },
  nyttPunkt: (stedId: string, body: NyttPunkt) =>
    hent(({ signal, header }) => api.POST("/api/steder/{id}/punkter", { params: { header, path: { id: stedId } }, body, signal })),
  slettPunkt: (stedId: string, point_id: string) =>
    hent(async ({ signal, header }) => {
      const svar = await api.DELETE("/api/steder/{id}/punkter/{point_id}", { params: { header, path: { id: stedId, point_id } }, signal });
      return { ...svar, data: svar.response.ok };
    }),
  ruter: async () =>
    // Med dagens dato, så `assignment_for_date` tar med bytte for i natt.
    (
      await hent(({ signal, header }) =>
        api.GET("/api/sesongdrift/ruter", { params: { header, query: { dato: new Date().toLocaleDateString("sv-SE") } }, signal }),
      )
    ).filter((r) => !r.archived),
  /** Veien gjennom punktene, langs veinettet, og kjøretiden. En eldre server sender ikke tiden. */
  vei: async (punkter: { lat: number; lon: number }[]) => {
    const svar = await hent(({ signal, header }) =>
      api.POST("/api/kart/snap", { params: { header }, body: { points: punkter.map((p) => [p.lon, p.lat]) }, signal }),
    );
    const linje = (svar.geometry as { coordinates?: number[][] }).coordinates ?? [];
    return { vei: linje.map(([lon, lat]) => ({ lat, lon })), sek: (svar.duration_s as number | undefined) ?? null };
  },
  startTur: (body: Schemas["StartTrip"]) =>
    hent(({ signal, header }) => api.POST("/api/sesongdrift/turer", { params: { header }, body, signal })),
  sendPunkter: (id: string, points: Punkt[]) =>
    hent(({ signal, header }) =>
      api.POST("/api/sesongdrift/turer/{id}/punkter", { params: { header, path: { id } }, body: { points }, signal }),
    ),
  avsluttTur: (id: string, ended_at: string) =>
    hent(({ signal, header }) =>
      api.POST("/api/sesongdrift/turer/{id}/avslutt", { params: { header, path: { id } }, body: { ended_at }, signal }),
    ),
  settAktivitet: (id: string, activity: Aktivitet, at: string) =>
    hent(({ signal, header }) =>
      api.POST("/api/sesongdrift/turer/{id}/aktivitet", { params: { header, path: { id } }, body: { activity, at }, signal }),
    ),
  hjelp: () => hent(({ signal, header }) => api.GET("/api/sesongdrift/hjelp", { params: { header }, signal })),
  sporOmAHjelpe: (id: string) =>
    hent(async ({ signal, header }) => {
      const svar = await api.POST("/api/sesongdrift/turer/{id}/hjelp", { params: { header, path: { id } }, signal });
      return { ...svar, data: svar.response.ok };
    }),
  svarPaHjelp: (id: string, accept: boolean) =>
    hent(async ({ signal, header }) => {
      const svar = await api.PUT("/api/sesongdrift/hjelp/{id}", { params: { header, path: { id } }, body: { accept }, signal });
      return { ...svar, data: svar.response.ok };
    }),
  aktivTur: () => hent(({ signal, header }) => api.GET("/api/sesongdrift/turer/aktiv", { params: { header }, signal })),
  nyttSted: (id: string, sted: NyttSted) =>
    hent(({ signal, header }) =>
      api.POST("/api/sesongdrift/turer/{id}/steder", { params: { header, path: { id } }, body: sted, signal }),
    ),
  settStatus: (id: string, site_id: string, status: Markering | null, at?: string, reason?: Grunn) =>
    hent(({ signal, header }) =>
      api.PUT("/api/sesongdrift/turer/{id}/steder/{site_id}", {
        params: { header, path: { id, site_id } },
        body: { status, at, reason },
        signal,
      }),
    ),
};
