// Enkle mål for visning mens man tegner. Serveren regner de endelige tallene med PostGIS.
import type { Geometry, Position } from "geojson";

const R = 6_371_008.8;
const rad = (g: number) => (g * Math.PI) / 180;

export function lengdeM(linje: Position[]): number {
  let sum = 0;
  for (let i = 1; i < linje.length; i++) {
    const [lon1, lat1] = linje[i - 1];
    const [lon2, lat2] = linje[i];
    const dLat = rad(lat2 - lat1);
    const dLon = rad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
    sum += 2 * R * Math.asin(Math.sqrt(a));
  }
  return sum;
}

/** Areal av en ring på kuleflaten (samme metode som mange kartbibliotek bruker). */
export function arealM2(ring: Position[]): number {
  if (ring.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [lon1, lat1] = ring[i];
    const [lon2, lat2] = ring[(i + 1) % ring.length];
    sum += rad(lon2 - lon1) * (2 + Math.sin(rad(lat1)) + Math.sin(rad(lat2)));
  }
  return Math.abs((sum * R * R) / 2);
}

const tall = new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 0 });

export const visMeter = (m: number) => (m >= 10_000 ? `${(m / 1000).toFixed(1).replace(".", ",")} km` : `${tall.format(m)} m`);
/** Hvor langt noen har kjørt. En sjåfør tenker i kilometer, så her holder én desimal. */
export const visKjort = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1).replace(".", ",")} km` : `${tall.format(m)} m`);
export const visAreal = (m2: number) =>
  m2 >= 1_000_000 ? `${(m2 / 1_000_000).toFixed(1).replace(".", ",")} km²` : `${tall.format(m2)} m²`;

export const avstandM = (a: Position, b: Position) => lengdeM([a, b]);

/** Et punkt som representerer stedet: punktet selv, midten av veien eller snittet av hjørnene. */
export function midtpunkt(g: Geometry | null): Position | null {
  if (!g) return null;
  const snitt = (ps: Position[]): Position | null =>
    ps.length ? [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length] : null;
  switch (g.type) {
    case "Point":
      return g.coordinates;
    case "LineString":
      return g.coordinates[Math.floor(g.coordinates.length / 2)] ?? null;
    case "MultiLineString":
      return snitt(g.coordinates.flat());
    case "Polygon":
      return snitt(g.coordinates[0] ?? []);
    case "MultiPolygon":
      return snitt(g.coordinates.flatMap((p) => p[0] ?? []));
    default:
      return null;
  }
}

/** Ligger punktet inne i ringen (strålemetoden)? Ringen kan være lukket eller åpen. */
export function punktIRing(ring: Position[], p: Position): boolean {
  let inne = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inne = !inne;
  }
  return inne;
}
