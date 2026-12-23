// Bilen på kartet: en pil som viser kjøreretningen (en prikk til vi vet retningen). Flyttes i samme takt som
// kartet (useKartglid.ts). Egen komponent, så bare den tegnes på nytt mens den glir.
import { useEffect, useState } from "react";
import { Platform, View } from "react-native";
import { Marker } from "react-native-maps";
import Svg, { Circle, Path } from "react-native-svg";
import type { Bil } from "../lib/glid";
import type { Kartglid } from "../lib/useKartglid";
import { paaFoto, useTheme } from "../lib/theme";

/** Apples kart kan ikke dreie markører, så der dreies tegningen, i forhold til hvordan kartet er snudd. */
const DREI_SELV = Platform.OS === "ios";

export function BilMarkor({ glid }: { glid: Kartglid }) {
  const { flis } = useTheme();
  const [vist, setVist] = useState<{ bil: Bil; kartretning: number } | null>(null);
  useEffect(() => glid.lytt((bil, kartretning) => setVist({ bil, kartretning })), [glid]);
  if (!vist) return null;

  const { bil, kartretning } = vist;
  const harRetning = bil.retning != null;
  const grader = bil.retning ?? 0;
  return (
    <Marker
      key={harRetning ? "pil" : "prikk"}
      coordinate={{ latitude: bil.lat, longitude: bil.lon }}
      anchor={{ x: 0.5, y: 0.5 }}
      flat
      rotation={DREI_SELV ? 0 : grader}
      tracksViewChanges={false}
      zIndex={10}
    >
      <View style={DREI_SELV && harRetning && { transform: [{ rotate: `${grader - kartretning}deg` }] }}>
        {harRetning ? (
          <Svg width={40} height={40} viewBox="0 0 40 40">
            <Circle cx={20} cy={20} r={19} fill={paaFoto.kant} stroke={flis.bla} strokeWidth={0.75} />
            <Path d="M20 7.5 L29 29 L20 24.5 L11 29 Z" fill={flis.bla} strokeLinejoin="round" />
          </Svg>
        ) : (
          <Svg width={24} height={24} viewBox="0 0 24 24">
            <Circle cx={12} cy={12} r={9.5} fill={flis.bla} stroke={paaFoto.kant} strokeWidth={3} />
          </Svg>
        )}
      </View>
    </Marker>
  );
}
