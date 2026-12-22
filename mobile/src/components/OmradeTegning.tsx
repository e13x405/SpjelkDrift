// Området bilen er inne på: lyst der snøen ligger, grønt omtrent der bilen har kjørt. Sporet har ingen skarp
// kant, for GPS-en bommer med noen meter: det er tettest i midten og svakere utover så langt den kan bomme.
import { Fragment } from "react";
import { Polygon, Polyline } from "react-native-maps";
import type { Omrade } from "../lib/omrade";
import { paaFoto, useTheme } from "../lib/theme";

const punkt = (p: number[]) => ({ latitude: p[1], longitude: p[0] });

/** Lagene i sporet, ytterst først: hvor mye av usikkerheten som tas med på hver side, og hvor tett det er. */
const LAG = [
  { ut: 1, tetthet: "26" },
  { ut: 0.5, tetthet: "33" },
  { ut: 0, tetthet: "40" },
];

type Props = {
  omrade: Omrade;
  kjort: { lat: number; lon: number }[][];
  /** Sporets bredde og hvor mye GPS-en kan bomme, i punkter på skjermen. */
  bredde: number;
  usikkert: number;
  /** Oppå flyfoto: bildet skal synes, så området har bare kant. */
  foto?: boolean;
};

export function OmradeTegning({ omrade, kjort, bredde, usikkert, foto }: Props) {
  const { c } = useTheme();
  const ok = foto ? paaFoto.ok : c.ok;
  return (
    <>
      {omrade.flater.map(([ytre, ...hull], i) => (
        <Polygon key={`f${i}`} coordinates={ytre.map(punkt)} holes={hull.map((r) => r.map(punkt))} fillColor={foto ? paaFoto.kant + "1A" : c.surface + "CC"} strokeColor={foto ? paaFoto.kant : c.text} strokeWidth={foto ? 4 : 3} zIndex={1} />
      ))}
      {kjort.map((s, i) => {
        const punkter = s.map((p) => ({ latitude: p.lat, longitude: p.lon }));
        return (
          <Fragment key={`k${i}`}>
            {LAG.map((l, j) => (
              <Polyline
                key={j}
                coordinates={punkter}
                strokeColor={ok + l.tetthet}
                strokeWidth={bredde + 2 * usikkert * l.ut}
                lineCap="round"
                lineJoin="round"
                zIndex={2 + j}
              />
            ))}
          </Fragment>
        );
      })}
    </>
  );
}
