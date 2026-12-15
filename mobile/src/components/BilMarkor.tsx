// Bilen på kartet: en pil som viser kjøreretningen (en prikk til vi vet retningen). Glir mellom
// GPS-punktene i stedet for å hoppe. Egen komponent, så bare den tegnes på nytt mens den glir.
import { useEffect, useRef, useState } from "react";
import { Marker } from "react-native-maps";
import Svg, { Circle, Path } from "react-native-svg";
import { meter, type KartPosisjon } from "../lib/kartposisjon";
import { useTheme } from "../lib/theme";

/** Så lenge glir pilen fra forrige punkt til det nye. Litt under intervallet på ett sekund. */
export const GLI_MS = 900;

export function BilMarkor({ pos, retning }: { pos: KartPosisjon; retning: number | null }) {
  const { c } = useTheme();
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
      key={harRetning ? "pil" : "prikk"}
      coordinate={{ latitude: vist.lat, longitude: vist.lon }}
      anchor={{ x: 0.5, y: 0.5 }}
      flat
      rotation={retning ?? 0}
      tracksViewChanges={false}
      zIndex={10}
    >
      {harRetning ? (
        <Svg width={34} height={34} viewBox="0 0 34 34">
          <Path d="M17 3 L28 29 L17 22.5 L6 29 Z" fill={c.action} stroke={c.onAction} strokeWidth={2.5} strokeLinejoin="round" />
        </Svg>
      ) : (
        <Svg width={24} height={24} viewBox="0 0 24 24">
          <Circle cx={12} cy={12} r={9.5} fill={c.action} stroke={c.onAction} strokeWidth={3} />
        </Svg>
      )}
    </Marker>
  );
}
