// Spørringer og lagring for steder, kunder, ruter, avtaler og live-kartet.
import { queryOptions, type QueryClient } from "@tanstack/react-query";
import type { Geometry, LineString, Position } from "geojson";
import { api } from "./api";
import type { AvtaleInn, KundeInn, Rute, RuteInn, StedInn, TurAvvik } from "./typer";
import { lagreFil } from "./nedlasting";

type Resultat<T> = { data?: T; error?: { message?: string } | unknown; response: Response };

/** Gir data, eller kaster en feil med serverens melding. */
export async function krev<T>(kall: Promise<Resultat<T>>): Promise<T> {
  const { data, error, response } = await kall;
  if (error !== undefined || !response.ok) {
    const melding = (error as { message?: string } | undefined)?.message;
    throw new Error(melding ?? `Noe gikk galt (${response.status})`);
  }
  return data as T;
}

/**
 * Legger det lagrede inn i lista med en gang (så neste side viser det uten å vente),
 * og henter lista på nytt i bakgrunnen.
 */
export function leggIListe<T extends { id: string }>(qc: QueryClient, nokkel: string, lagret: T) {
  qc.setQueryData<T[]>([nokkel], (liste) =>
    liste ? (liste.some((x) => x.id === lagret.id) ? liste.map((x) => (x.id === lagret.id ? lagret : x)) : [...liste, lagret]) : liste,
  );
  void qc.invalidateQueries({ queryKey: [nokkel] });
}

export const stederQuery = queryOptions({
  queryKey: ["steder"],
  queryFn: () => krev(api.GET("/api/steder")),
});

export const kunderQuery = queryOptions({
  queryKey: ["kunder"],
  queryFn: () => krev(api.GET("/api/kunder")),
});

/** Også arkiverte kunder og steder, til arkivet. */
export const alleKunderQuery = queryOptions({
  queryKey: ["kunder", "alle"],
  queryFn: () => krev(api.GET("/api/kunder", { params: { query: { arkiverte: true } } })),
});
export const alleStederQuery = queryOptions({
  queryKey: ["steder", "alle"],
  queryFn: () => krev(api.GET("/api/steder", { params: { query: { arkiverte: true } } })),
});

export const ruterQuery = queryOptions({
  queryKey: ["ruter"],
  queryFn: () => krev(api.GET("/api/sesongdrift/ruter")),
});

/** Også arkiverte ruter, til å finne gamle turer. */
export const alleRuterQuery = queryOptions({
  queryKey: ["ruter", "alle"],
  queryFn: () => krev(api.GET("/api/sesongdrift/ruter", { params: { query: { arkiverte: true } } })),
});

/** Rutene med hvem som kjører på en bestemt dato (YYYY-MM-DD). */
export const ruterDatoQuery = (dato: string) =>
  queryOptions({
    queryKey: ["ruter", "dato", dato],
    queryFn: () => krev(api.GET("/api/sesongdrift/ruter", { params: { query: { dato } } })),
  });

/** Fast sjåfør på ruta. Maskin, steder, veier og rekkefølge beholdes. */
export const settFastSjafor = (r: Rute, user_id: string | null) =>
  lagreRute(r.id, { name: r.name, site_ids: r.site_ids, steps: r.steps, assignment: { user_id, equipment_id: r.assignment.equipment_id ?? null } });

/** Bytt sjåfør og/eller maskin for én natt (tom verdi = ingen den natten). */
export const settNatt = (id: string, dato: string, body: { user_id: string | null; equipment_id: string | null }) =>
  krev(api.PUT("/api/sesongdrift/ruter/{id}/natt/{dato}", { params: { path: { id, dato } }, body }));

/** Fjern bytte for en natt, så den faste tildelingen gjelder igjen. */
export const slettNatt = (id: string, dato: string) =>
  krev(api.DELETE("/api/sesongdrift/ruter/{id}/natt/{dato}", { params: { path: { id, dato } } }));

export const avtalerQuery = queryOptions({
  queryKey: ["avtaler"],
  queryFn: () => krev(api.GET("/api/sesongdrift/avtaler")),
});

/** Pågående turer. Polles, ingen websockets. */
export const liveQuery = queryOptions({
  queryKey: ["live"],
  queryFn: () => krev(api.GET("/api/sesongdrift/live")),
  refetchInterval: 10_000,
});

/** Din egen tur som pågår, eller null. */
export const aktivTurQuery = queryOptions({
  queryKey: ["tur", "aktiv"],
  queryFn: () => krev(api.GET("/api/sesongdrift/turer/aktiv")),
  refetchInterval: 15_000,
});

export const sporQuery = (turId: string) =>
  queryOptions({
    queryKey: ["spor", turId],
    queryFn: () =>
      krev(api.GET("/api/sesongdrift/turer/{id}/spor", { params: { path: { id: turId }, query: { minutter: 30 } } })),
    refetchInterval: 15_000,
  });

export const lagreSted = (id: string | null, body: StedInn) =>
  id
    ? krev(api.PUT("/api/steder/{id}", { params: { path: { id } }, body }))
    : krev(api.POST("/api/steder", { body }));

export const lagreKunde = (id: string | null, body: KundeInn) =>
  id
    ? krev(api.PUT("/api/kunder/{id}", { params: { path: { id } }, body }))
    : krev(api.POST("/api/kunder", { body }));

export const lagreRute = (id: string | null, body: RuteInn) =>
  id
    ? krev(api.PUT("/api/sesongdrift/ruter/{id}", { params: { path: { id } }, body }))
    : krev(api.POST("/api/sesongdrift/ruter", { body }));

export const lagreAvtale = (id: string | null, body: AvtaleInn) =>
  id
    ? krev(api.PUT("/api/sesongdrift/avtaler/{id}", { params: { path: { id } }, body }))
    : krev(api.POST("/api/sesongdrift/avtaler", { body }));

export const fakturagrunnlagQuery = (fra: string, til: string) =>
  queryOptions({
    queryKey: ["fakturagrunnlag", fra, til],
    queryFn: () => krev(api.GET("/api/sesongdrift/fakturagrunnlag", { params: { query: { fra, til } } })),
  });

/** Henter CSV-filen (trenger X-Org-Id, så ikke vanlig lenke) og lagrer den. */
export async function lastNedFakturagrunnlag(fra: string, til: string) {
  const { data, response } = await api.GET("/api/sesongdrift/fakturagrunnlag.csv", {
    params: { query: { fra, til } },
    parseAs: "blob",
  });
  if (!response.ok || !data) throw new Error(`Kunne ikke lage filen (${response.status})`);
  lagreFil(data as Blob, `fakturagrunnlag-${fra}-${til}.csv`);
}

export const dokumenterQuery = (avtaleId: string) =>
  queryOptions({
    queryKey: ["dokumenter", avtaleId],
    queryFn: () =>
      krev(api.GET("/api/sesongdrift/avtaler/{id}/dokumenter", { params: { path: { id: avtaleId } } })),
  });

/** Laster opp en PDF som rå body (ikke JSON). */
export const lastOppDokument = (avtaleId: string, fil: File) =>
  krev(
    api.POST("/api/sesongdrift/avtaler/{id}/dokumenter", {
      params: { path: { id: avtaleId }, query: { navn: fil.name } },
      body: fil as unknown as number[],
      bodySerializer: (b) => b as unknown as BodyInit,
      headers: { "Content-Type": "application/pdf" },
    }),
  );

export const lagAvtaleDokument = (avtaleId: string) =>
  krev(api.POST("/api/sesongdrift/avtaler/{id}/lag-avtale", { params: { path: { id: avtaleId } } }));

export const slettFil = (id: string) => krev(api.DELETE("/api/filer/{id}", { params: { path: { id } } }));

/** Henter en fil (trenger X-Org-Id) og åpner den i ny fane, eller lagrer den. */
export async function hentFil(id: string, filnavn: string, lagre: boolean) {
  // Fanen åpnes før kallet, ellers stopper nettleseren den som popup.
  const fane = lagre ? null : window.open("", "_blank");
  const { data, response } = await api.GET("/api/filer/{id}", { params: { path: { id } }, parseAs: "blob" });
  if (!response.ok || !data) {
    fane?.close();
    throw new Error(`Kunne ikke hente filen (${response.status})`);
  }
  if (!fane) return lagreFil(data as Blob, filnavn);
  const url = URL.createObjectURL(data as Blob);
  fane.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
}

/**
 * Lar streken følge veien mellom to klikk. Gir null når snapping ikke er satt opp (OSRM mangler),
 * så tegner vi rett strek i stedet.
 */
export async function snapp(fra: Position, til: Position): Promise<Position[] | null> {
  const { data, response } = await api.POST("/api/kart/snap", {
    body: { points: [fra, til] as [number, number][] },
  });
  if (!response.ok || !data) return null;
  const g = data.geometry as unknown as Geometry;
  return g.type === "LineString" ? (g as LineString).coordinates : null;
}

/** Tidligere turer i en periode (YYYY-MM-DD), nyeste først. Tomme filtre gir samme nøkkel som ingen, så sidene deler svaret. */
export const turloggQuery = (fra: string, til: string, filter: { rute?: string; sjafor?: string; sted?: string } = {}) => {
  const query = { fra, til, route_id: filter.rute || undefined, user_id: filter.sjafor || undefined, site_id: filter.sted || undefined };
  return queryOptions({
    queryKey: ["turlogg", query],
    queryFn: () => krev(api.GET("/api/sesongdrift/turer", { params: { query } })),
  });
};

export const avsluttTur = (id: string, ended_at: string) =>
  krev(api.POST("/api/sesongdrift/turer/{id}/avslutt", { params: { path: { id } }, body: { ended_at } }));

/** Lederens svar på «Bør sjekkes»: ble stedet kjørt? */
export const avklarStopp = (id: string, site_id: string, done: boolean) =>
  krev(api.PUT("/api/sesongdrift/turer/{id}/steder/{site_id}/avklar", { params: { path: { id, site_id } }, body: { done } }));

/** Avvikene sjåførene har tatt bilde av, og som ikke er ordnet. Bare for ledere. */
export const turAvvikQuery = queryOptions({
  queryKey: ["turavvik"],
  queryFn: () => krev(api.GET("/api/sesongdrift/avvik")),
});

type Avviksbilde = Pick<TurAvvik, "kind" | "lat" | "lon">;
/** Tar sjåføren flere bilder av et avvik, får de samme type og nøyaktig samme punkt. Uten punkt vet vi det ikke. */
export const sammeAvvik = (a: Avviksbilde, b: Avviksbilde) => a.lat != null && a.lat === b.lat && a.lon === b.lon && a.kind === b.kind;

/** Bildene samlet per avvik. Rekkefølgen av avvikene beholdes, og bildene i hvert står med det eldste først. */
export function perAvvik(bilder: TurAvvik[]): TurAvvik[][] {
  const ut: TurAvvik[][] = [];
  for (const b of bilder) {
    const avvik = ut.find(([a]) => a!.trip_id === b.trip_id && sammeAvvik(a!, b));
    if (avvik) avvik.push(b);
    else ut.push([b]);
  }
  return ut.map((a) => a.sort((x, y) => x.taken_at.localeCompare(y.taken_at)));
}

/** Merker avviket som ordnet, eller åpner det igjen. Gjelder alle bildene av det. */
export async function settOrdnet(ider: string[], handled: boolean) {
  await Promise.all(ider.map((id) => settBildeOrdnet(id, handled)));
}

async function settBildeOrdnet(id: string, handled: boolean) {
  const { error, response } = await api.PUT("/api/sesongdrift/bilder/{id}/ordnet", { params: { path: { id } }, body: { handled } });
  if (!response.ok) throw new Error(error?.message ?? "Kunne ikke lagre");
}

export const turQuery = (id: string) =>
  queryOptions({
    queryKey: ["tur", id],
    queryFn: () => krev(api.GET("/api/sesongdrift/turer/{id}", { params: { path: { id } } })),
  });

/** Hele sporet for en tur (ikke bare siste halvtime). */
export const heltSporQuery = (id: string) =>
  queryOptions({
    queryKey: ["spor", id, "helt"],
    queryFn: () => krev(api.GET("/api/sesongdrift/turer/{id}/spor", { params: { path: { id } } })),
  });

/** Steder (og kundene deres) fra et regneark lagret som CSV. `prov` sjekker filen uten å lagre. */
export const importerSteder = (fil: File, prov: boolean) =>
  krev(
    api.POST("/api/steder/import", {
      params: { query: { prov } },
      body: fil as unknown as string,
      bodySerializer: (b) => b as BodyInit,
      headers: { "Content-Type": "text/csv" },
    }),
  );

/** Veiene (fra Vegvesenets vegnett) som ligger i et tegnet område. */
export const veierIOmrade = (polygon: Position[]) =>
  krev(api.POST("/api/kart/veier-i-omrade", { body: { polygon: polygon as [number, number][] } }));
