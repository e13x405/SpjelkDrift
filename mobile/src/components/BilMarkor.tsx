// Bilen på kartet: skjæret fra logoen, vendt dit bilen kjører (en prikk til vi vet retningen). Glir mellom
// GPS-punktene i stedet for å hoppe. Egen komponent, så bare den tegnes på nytt mens den glir.
import { useEffect, useRef, useState } from "react";
import { Marker } from "react-native-maps";
import Svg, { Circle, Path } from "react-native-svg";
import { meter, type KartPosisjon } from "../lib/kartposisjon";
import { paaFoto, useTheme } from "../lib/theme";

/** Så lenge glir pilen fra forrige punkt til det nye. Litt under intervallet på ett sekund. */
export const GLI_MS = 900;

export function BilMarkor({ pos, retning }: { pos: KartPosisjon; retning: number | null }) {
  const { c, flis } = useTheme();
  const [vist, setVist] = useState({ lat: pos.lat, lon: pos.lon });
  const naa = useRef(vist);

  useEffect(() => {
    const fra = naa.current;
    // Langt hopp (f.eks. etter en stund uten dekning): flytt rett dit.
    if (meter(fra, pos) > 300) {
      naa.current = { lat: pos.lat, lon: pos.lon };
      setVist(naa.current);
      return;
    }
    const start = Date.now();
    let id = 0;
    const steg = () => {
      const k = Math.min((Date.now() - start) / GLI_MS, 1);
      naa.current = { lat: fra.lat + (pos.lat - fra.lat) * k, lon: fra.lon + (pos.lon - fra.lon) * k };
      setVist(naa.current);
      if (k < 1) id = requestAnimationFrame(steg);
    };
    id = requestAnimationFrame(steg);
    return () => cancelAnimationFrame(id);
  }, [pos.lat, pos.lon]);

  const harRetning = retning != null;
  return (
    <Marker
      key={harRetning ? "skjaer" : "prikk"}
      coordinate={{ latitude: vist.lat, longitude: vist.lon }}
      anchor={{ x: 0.5, y: 0.5 }}
      flat
      rotation={retning ?? 0}
      tracksViewChanges={false}
      zIndex={10}
    >
      {harRetning ? (
        <Svg width={48} height={48} viewBox="0 0 48 48">
          <Circle cx={24} cy={24} r={22} fill={c.action} stroke={paaFoto.kant} strokeWidth={3} />
          <Path d="M13 29 L24 18.5 L35 29" fill="none" stroke={c.onAction} strokeWidth={5.5} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      ) : (
        <Svg width={24} height={24} viewBox="0 0 24 24">
          <Circle cx={12} cy={12} r={9.5} fill={flis.bla} stroke={paaFoto.kant} strokeWidth={3} />
        </Svg>
      )}
    </Marker>
  );
}
