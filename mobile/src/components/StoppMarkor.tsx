// Stedet på kartet. Før turen har stedene samme nummer som i listen under, så rekkefølgen kan leses rett av kartet.
// På turen er ferdige steder grønne med hake, så det som gjenstår skiller seg ut.
import { memo, useEffect, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import type { Stopp } from "../lib/sesongdrift";
import { paaFoto, useTheme } from "../lib/theme";
import { Ikon } from "./Ikon";
import { Marker } from "react-native-maps";
import { STATUSTEKST } from "./TurArk";

type Props = { stopp: Stopp; nummer?: number; foto: boolean; onTrykk: (s: Stopp) => void };

export const StoppMarkor = memo(
  function StoppMarkor({ stopp: s, nummer, foto, onTrykk }: Props) {
    const { c } = useTheme();
    // Android tar et bilde av markøren. Haken må være tegnet først, ellers blir den borte.
    const [tegnet, setTegnet] = useState(Platform.OS !== "android");
    useEffect(() => {
      const id = setTimeout(() => setTegnet(true), 500);
      return () => clearTimeout(id);
    }, []);
    const kant = foto ? paaFoto.kant : c.surface;
    return (
      <Marker
        coordinate={{ latitude: s.lat, longitude: s.lon }}
        title={s.name}
        description={STATUSTEKST[s.status]}
        onPress={() => onTrykk(s)}
        anchor={{ x: 0.5, y: 0.5 }}
        tracksViewChanges={!tegnet}
      >
        {s.status === "ferdig" || s.status === "hoppet_over" ? (
          <View style={[styles.gjort, { backgroundColor: s.status === "ferdig" ? c.ok : c.muted, borderColor: kant }]}>
            <Ikon navn={s.status === "ferdig" ? "hake" : "hopp"} farge={c.surface} str={12} tykk />
          </View>
        ) : nummer != null ? (
          <View style={[styles.nummer, { backgroundColor: c.surface, borderColor: c.ok }]}>
            <Text allowFontScaling={false} style={[styles.tall, { color: c.text }]}>{nummer}</Text>
          </View>
        ) : (
          <View style={[styles.prikk, { backgroundColor: s.status === "besokt" ? c.action : c.surface, borderColor: s.status === "besokt" ? kant : c.ok }]} />
        )}
      </Marker>
    );
  },
  (a, b) => a.stopp.status === b.stopp.status && a.stopp.lat === b.stopp.lat && a.stopp.lon === b.stopp.lon && a.stopp.name === b.stopp.name && a.nummer === b.nummer && a.foto === b.foto && a.onTrykk === b.onTrykk,
);

const styles = StyleSheet.create({
  gjort: { width: 24, height: 24, borderRadius: 12, borderWidth: 2.5, alignItems: "center", justifyContent: "center" },
  nummer: { minWidth: 26, height: 26, borderRadius: 13, borderWidth: 2.5, paddingHorizontal: 3, alignItems: "center", justifyContent: "center" },
  tall: { fontSize: 13, fontWeight: "700", fontVariant: ["tabular-nums"] },
  prikk: { width: 18, height: 18, borderRadius: 9, borderWidth: 3.5 },
});
