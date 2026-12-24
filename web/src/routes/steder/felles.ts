import type { Feature, FeatureCollection, Geometry } from "geojson";
import type { Sted, StedInn } from "../../lib/typer";

/** Stedets form i kartet: tegnet geometri, ellers ankerpunktet. */
export function stedGeometri(s: Sted): Geometry | null {
  if (s.geometry) return s.geometry as unknown as Geometry;
  if (s.lat != null && s.lon != null) return { type: "Point", coordinates: [s.lon, s.lat] };
  return null;
}

/** Alle feltene slik de er lagret. Det som utelates når et sted lagres, blir tømt. */
export const stedInn = (s: Sted): StedInn => ({
  name: s.name,
  kind: s.kind,
  address: s.address,
  customer_id: s.customer_id,
  radius_m: s.radius_m,
  contact_name: s.contact_name,
  contact_phone: s.contact_phone,
  note: s.note,
  plan_minutes: s.plan_minutes,
  geometry: s.geometry,
  lat: s.lat,
  lon: s.lon,
  archived: s.archived,
});

export function stederSomGeoJson(steder: Sted[], valgt?: ReadonlySet<string>): FeatureCollection {
  const features: Feature[] = [];
  for (const s of steder) {
    const geometry = stedGeometri(s);
    if (geometry) features.push({ type: "Feature", id: s.id, properties: { id: s.id, valgt: !!valgt?.has(s.id) }, geometry });
  }
  return { type: "FeatureCollection", features };
}
