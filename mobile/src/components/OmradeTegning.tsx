// Området bilen er inne på: lyst der snøen ligger, grønt der skjæret har gått.
import { Polygon, Polyline } from "react-native-maps";
import type { Omrade } from "../lib/omrade";
import { useTheme } from "../lib/theme";

const punkt = (p: number[]) => ({ latitude: p[1], longitude: p[0] });

/** `bredde` er skjærets bredde i punkter på skjermen. */
export function OmradeTegning({ omrade, kjort, bredde }: { omrade: Omrade; kjort: { lat: number; lon: number }[][]; bredde: number }) {
  const { c } = useTheme();
  return (
    <>
      {omrade.flater.map(([ytre, ...hull], i) => (
        <Polygon key={`f${i}`} coordinates={ytre.map(punkt)} holes={hull.map((r) => r.map(punkt))} fillColor={c.surface + "CC"} strokeColor={c.text} strokeWidth={3} zIndex={1} />
      ))}
      {kjort.map((s, i) => (
        <Polyline
          key={`k${i}`}
          coordinates={s.map((p) => ({ latitude: p.lat, longitude: p.lon }))}
          strokeColor={c.ok}
          strokeWidth={bredde}
          lineCap="round"
          lineJoin="round"
          zIndex={2}
        />
      ))}
    </>
  );
}
