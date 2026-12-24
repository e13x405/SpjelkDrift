// Omregning mellom lengde/bredde og UTM sone 33 (EPSG:25833), med Krügers rekker. Kartverket har de mest detaljerte
// kartflisene i dette rutenettet, og det dekker hele landet.
import type { Position } from "geojson";

const N = 1 / 298.257222101 / (2 - 1 / 298.257222101);
const A = (6_378_137 / (1 + N)) * (1 + N ** 2 / 4 + N ** 4 / 64) * 0.9996;
const E = (2 * Math.sqrt(N)) / (1 + N);
const FRAM = [N / 2 - (2 / 3) * N ** 2 + (5 / 16) * N ** 3, (13 / 48) * N ** 2 - (3 / 5) * N ** 3, (61 / 240) * N ** 3];
const TILBAKE = [N / 2 - (2 / 3) * N ** 2 + (37 / 96) * N ** 3, N ** 2 / 48 + N ** 3 / 15, (17 / 480) * N ** 3];
const BREDDE = [2 * N - (2 / 3) * N ** 2 - 2 * N ** 3, (7 / 3) * N ** 2 - (8 / 5) * N ** 3, (56 / 15) * N ** 3];
const LON0 = 15;
const RAD = Math.PI / 180;

export function tilUtm33([lon, lat]: Position): [number, number] {
  const s = Math.sin(lat * RAD);
  const t = Math.sinh(Math.atanh(s) - E * Math.atanh(E * s));
  const l = (lon - LON0) * RAD;
  const xi = Math.atan2(t, Math.cos(l));
  const eta = Math.atanh(Math.sin(l) / Math.hypot(1, t));
  const sum = (f: (j: number) => number) => FRAM.reduce((n, a, i) => n + a * f(2 * (i + 1)), 0);
  return [
    500_000 + A * (eta + sum((j) => Math.cos(j * xi) * Math.sinh(j * eta))),
    A * (xi + sum((j) => Math.sin(j * xi) * Math.cosh(j * eta))),
  ];
}

export function fraUtm33(ost: number, nord: number): Position {
  const xi0 = nord / A;
  const eta0 = (ost - 500_000) / A;
  const sum = (f: (j: number) => number) => TILBAKE.reduce((n, b, i) => n + b * f(2 * (i + 1)), 0);
  const xi = xi0 - sum((j) => Math.sin(j * xi0) * Math.cosh(j * eta0));
  const eta = eta0 - sum((j) => Math.cos(j * xi0) * Math.sinh(j * eta0));
  const chi = Math.asin(Math.sin(xi) / Math.cosh(eta));
  const lat = chi + BREDDE.reduce((n, d, i) => n + d * Math.sin(2 * (i + 1) * chi), 0);
  return [LON0 + Math.atan2(Math.sinh(eta), Math.cos(xi)) / RAD, lat / RAD];
}
