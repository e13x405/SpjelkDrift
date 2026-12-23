// Portkoden på arket. Koden er det sjåføren leter etter, så den står tydeligst.
import { StyleSheet, Text, View } from "react-native";
import { useTheme } from "../lib/theme";
import { Ikon } from "./Ikon";

export function Portkode({ kode }: { kode: string }) {
  const { c } = useTheme();
  return (
    <View accessible accessibilityLabel={`Portkode ${kode}`} style={styles.rad}>
      <Ikon navn="lås" farge={c.muted} str={17} />
      <Text style={[styles.tekst, { color: c.muted }]} numberOfLines={1}>
        Portkode <Text style={{ color: c.text, fontWeight: "600" }}>{kode}</Text>
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  rad: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
  tekst: { flexShrink: 1, fontSize: 17, fontVariant: ["tabular-nums"] },
});
