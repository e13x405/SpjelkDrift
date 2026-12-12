// Spørringer og lagring for steder, kunder, ruter, avtaler og live-kartet.
import { queryOptions } from "@tanstack/react-query";
import type { Geometry, LineString, Position } from "geojson";
import { api } from "./api";
import type { AvtaleInn, KundeInn, RuteInn, StedInn } from "./typer";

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

export const stederQuery = queryOptions({
  queryKey: ["steder"],
  queryFn: () => krev(api.GET("/api/steder")),
});

export const kunderQuery = queryOptions({
  queryKey: ["kunder"],
  queryFn: () => krev(api.GET("/api/kunder")),
});

export const ruterQuery = queryOptions({
  queryKey: ["ruter"],
  queryFn: () => krev(api.GET("/api/sesongdrift/ruter")),
});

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
  const blob = data as Blob;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `fakturagrunnlag-${fra}-${til}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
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
