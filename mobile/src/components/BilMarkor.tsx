// Bilen på kartet: skjæret fra logoen i en dråpe med spissen dit bilen kjører (en prikk til vi vet retningen). Flyttes i samme takt som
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
  const { c, flis } = useTheme();
  const [vist, setVist] = useState<{ bil: Bil; kartretning: number } | null>(null);
  useEffect(() => glid.lytt((bil, kartretning) => setVist({ bil, kartretning })), [glid]);
  if (!vist) return null;

  const { bil, kartretning } = vist;
  const harRetning = bil.retning != null;
  const grader = bil.retning ?? 0;
  return (
    <Marker
      key={harRetning ? "skjaer" : "prikk"}
      coordinate={{ latitude: bil.lat, longitude: bil.lon }}
      anchor={{ x: 0.5, y: 0.5 }}
      flat
      rotation={DREI_SELV ? 0 : grader}
      tracksViewChanges={false}
      zIndex={10}
    >
      <View style={DREI_SELV && harRetning && { transform: [{ rotate: `${grader - kartretning}deg` }] }}>
        {harRetning ? (
          // Uten spissen ligner skjæret visere på en klokke når det er dreid. Bilen står midt i sirkelen.
          <Svg width={58} height={58} viewBox="0 0 58 58">
            <Path d="M29 3 L42 16.5 A18 18 0 1 1 16 16.5 Z" fill={c.action} stroke={paaFoto.kant} strokeWidth={3} strokeLinejoin="round" />
            <Path d="M20 33 L29 24.5 L38 33" fill="none" stroke={c.onAction} strokeWidth={4.5} strokeLinecap="round" strokeLinejoin="round" />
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
