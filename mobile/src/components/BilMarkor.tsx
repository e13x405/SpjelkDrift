// Bilen på kartet: skjæret fra logoen, vendt dit bilen kjører (en prikk til vi vet retningen). Flyttes i samme takt som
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
          <Svg width={48} height={48} viewBox="0 0 48 48">
            <Circle cx={24} cy={24} r={22} fill={c.action} stroke={paaFoto.kant} strokeWidth={3} />
            <Path d="M13 29 L24 18.5 L35 29" fill="none" stroke={c.onAction} strokeWidth={5.5} strokeLinecap="round" strokeLinejoin="round" />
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
