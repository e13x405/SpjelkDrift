import type { Feature, FeatureCollection, Geometry } from "geojson";
import type { Sted } from "../../lib/typer";

/** Stedets form i kartet: tegnet geometri, ellers ankerpunktet. */
export function stedGeometri(s: Sted): Geometry | null {
  if (s.geometry) return s.geometry as unknown as Geometry;
  if (s.lat != null && s.lon != null) return { type: "Point", coordinates: [s.lon, s.lat] };
  return null;
}

export function stederSomGeoJson(steder: Sted[], valgt?: ReadonlySet<string>): FeatureCollection {
  const features: Feature[] = [];
  for (const s of steder) {
    const geometry = stedGeometri(s);
    if (geometry) features.push({ type: "Feature", id: s.id, properties: { id: s.id, valgt: !!valgt?.has(s.id) }, geometry });
  }
  return { type: "FeatureCollection", features };
}
