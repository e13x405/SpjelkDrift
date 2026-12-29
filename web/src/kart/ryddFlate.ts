// MapLibre deler flater i trekanter, og forutsetter at ringene ikke krysser seg selv eller hverandre. En øy som går
// utenfor kanten, eller to hjørner dratt over hverandre, gir ellers skjeve fargefelt tvers over kartet.
// Her ryddes formen før den tegnes. Det som er lagret, endres ikke.
import type { Feature, FeatureCollection, Geometry, Position } from "geojson";
import polygonClipping, { type Geom, type MultiPolygon } from "polygon-clipping";

const ryddet = new WeakMap<Geometry, Geometry>();

function rydd(g: Geometry): Geometry {
  if (g.type !== "Polygon" && g.type !== "MultiPolygon") return g;
  const fra = ryddet.get(g);
  if (fra) return fra;
  let ut: Geometry = g;
  try {
    const former: Position[][][] = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
    const hver = former.map(([ytre, ...oyer]) =>
      polygonClipping.difference([ytre] as unknown as Geom, ...oyer.map((o) => [o] as unknown as Geom)),
    );
    // Former som ligger over hverandre slås sammen, ellers farges overlappet to ganger.
    const [forste, ...resten] = hver as MultiPolygon[];
    if (forste) ut = { type: "MultiPolygon", coordinates: polygonClipping.union(forste, ...resten) };
  } catch {
    // Går regningen galt, tegnes formen som den er.
  }
  ryddet.set(g, ut);
  return ut;
}

const ryddFeature = (f: Feature): Feature => (f.geometry ? { ...f, geometry: rydd(f.geometry) } : f);

export const tegnbar = (data: FeatureCollection | Feature): FeatureCollection | Feature =>
  data.type === "Feature" ? ryddFeature(data) : { ...data, features: data.features.map(ryddFeature) };
