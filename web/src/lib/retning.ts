import type { Geometry, Position } from "geojson";

/** Kortere enn dette er like gjerne GPS-støy fra en bil som står. */
const MINST_M = 15;

/** Hvilken vei bilen kjører (grader fra nord), ut fra slutten av sporet. Null når vi ikke vet det. */
export function retningFraSpor(spor: Geometry | null | undefined): number | null {
  const strek: Position[] | undefined = spor?.type === "LineString" ? spor.coordinates : spor?.type === "MultiLineString" ? spor.coordinates.at(-1) : undefined;
  const slutt = strek?.at(-1);
  if (!strek || !slutt) return null;
  for (let i = strek.length - 2; i >= 0; i--) {
    const nord = (slutt[1] - strek[i][1]) * 111_320;
    const ost = (slutt[0] - strek[i][0]) * 111_320 * Math.cos((slutt[1] * Math.PI) / 180);
    if (Math.hypot(nord, ost) >= MINST_M) return ((Math.atan2(ost, nord) * 180) / Math.PI + 360) % 360;
  }
  return null;
}
