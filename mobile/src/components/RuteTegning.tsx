// Veiene og områdene som er tegnet i ruta, på kartet. Grønt er det som skal brøytes, grått er kjørevei.
import { Fragment, memo } from "react";
import { Polygon, Polyline } from "react-native-maps";
import type { Rute } from "../lib/sesongdrift";
import { paaFoto, useTheme } from "../lib/theme";

export type LatLon = { latitude: number; longitude: number };
const punkt = (p: number[]): LatLon => ({ latitude: p[1], longitude: p[0] });

type Geometri = { type?: string; coordinates?: unknown };

function linjer(g: Geometri): number[][][] {
  if (g.type === "LineString") return [g.coordinates as number[][]];
  if (g.type === "MultiLineString") return g.coordinates as number[][][];
  return [];
}

/** Formene i et område, hver med den ytre ringen først og så øyene. */
function former(g: Geometri): number[][][][] {
  if (g.type === "Polygon") return [g.coordinates as number[][][]];
  if (g.type === "MultiPolygon") return g.coordinates as number[][][][];
  return [];
}

/** Alle punktene i tegningen, så kartet kan vise hele ruta. */
export function tegningspunkter(veier: Rute["roads"]): LatLon[] {
  return veier.flatMap((v) => {
    const g = v.geometry as Geometri;
    return [...former(g).map(([ytre]) => ytre), ...linjer(g)].flat().map(punkt);
  });
}

/** `dempet` når en annen linje på kartet er viktigere, som veien til neste sted. */
export const RuteTegning = memo(function RuteTegning({ veier, dempet, foto }: { veier: Rute["roads"]; dempet?: boolean; foto?: boolean }) {
  const { c } = useTheme();
  // Mørkegrønt og grått forsvinner i skog og asfalt på flyfoto.
  const [ok, vei] = foto ? [paaFoto.ok, paaFoto.kant] : [c.ok, c.muted];
  const svak = dempet ? (foto ? "99" : "66") : "";
  // En kant rundt streken løfter ruta fra veiene i kartet. Alle kantene ligger under alle strekene, så kryssene blir rene.
  const kant = dempet ? "transparent" : foto ? paaFoto.under : c.surface;
  return (
    <>
      {veier.map((v, i) =>
        v.kind === "jobb"
          ? linjer(v.geometry as Geometri).map((l, j) => <Polyline key={`${i}-${j}`} coordinates={l.map(punkt)} strokeColor={kant} strokeWidth={10} lineCap="round" lineJoin="round" />)
          : null,
      )}
      {veier.map((v, i) => {
        const g = v.geometry as Geometri;
        const jobb = v.kind === "jobb";
        return (
          <Fragment key={i}>
            {former(g).map(([ytre, ...hull], j) => (
              <Polygon key={`f${j}`} coordinates={ytre.map(punkt)} holes={hull.map((r) => r.map(punkt))} fillColor={ok + (foto ? "26" : "40")} strokeColor={ok + svak} strokeWidth={3} />
            ))}
            {linjer(g).map((l, j) => (
              <Polyline
                key={j}
                coordinates={l.map(punkt)}
                strokeColor={(jobb ? ok : vei) + svak}
                strokeWidth={jobb ? 6 : 3}
                lineDashPattern={jobb ? undefined : [6, 6]}
                lineCap="round"
                lineJoin="round"
              />
            ))}
          </Fragment>
        );
      })}
    </>
  );
});
