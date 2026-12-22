// Punktene som er merket på steder, som små skilt i kartet: gule å passe på, blå der snøen skal.
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Marker } from "react-native-maps";
import { punktType, type StedPunkt } from "../lib/stedsinfo";
import { useTheme } from "../lib/theme";
import { Ikon } from "./Ikon";

export function PunktIkon({ punkt, str = 30 }: { punkt: Pick<StedPunkt, "kind">; str?: number }) {
  const { c } = useTheme();
  const sno = punkt.kind === "snoplass";
  return (
    <View style={[styles.skilt, { width: str, height: str, backgroundColor: sno ? c.accentBg : c.warnBg, borderColor: sno ? c.link : c.warn }]}>
      <Ikon navn={punktType(punkt.kind).ikon} farge={sno ? c.link : c.warn} str={str * 0.6} />
    </View>
  );
}

function Punkt({ punkt }: { punkt: StedPunkt }) {
  // Android tar et bilde av markøren. Ikonet må være tegnet først, ellers blir skiltet tomt.
  const [tegnet, setTegnet] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setTegnet(true), 500);
    return () => clearTimeout(id);
  }, []);
  return (
    <Marker
      coordinate={{ latitude: punkt.lat, longitude: punkt.lon }}
      title={punktType(punkt.kind).navn}
      description={punkt.note ?? undefined}
      anchor={{ x: 0.5, y: 0.5 }}
      tracksViewChanges={!tegnet}
      zIndex={5}
    >
      <PunktIkon punkt={punkt} />
    </Marker>
  );
}

export function StedPunkter({ punkter }: { punkter: StedPunkt[] }) {
  const { scheme } = useTheme();
  return punkter.map((p) => <Punkt key={`${p.id}-${scheme}`} punkt={p} />);
}

const styles = StyleSheet.create({
  skilt: { alignItems: "center", justifyContent: "center", borderWidth: 2, borderRadius: 9 },
});
