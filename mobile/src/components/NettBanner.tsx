// Sier tydelig fra når telefonen ikke får sendt, og at det man gjør lagres og sendes senere.
// Vises øverst på skjermer der man registrerer noe. Ingenting å trykke på; den forsvinner når dekningen er tilbake.
import { StyleSheet, Text, View } from "react-native";
import { DEKNINGSTEKST } from "../lib/kontakt";
import { useTheme } from "../lib/theme";
import { useTur } from "../lib/tur";
import { Ikon } from "./Ikon";

export function NettBanner() {
  const { c, radius } = useTheme();
  const { dekning } = useTur();
  if (dekning === "ok") return null;
  return (
    <View accessibilityRole="alert" style={[styles.stripe, { backgroundColor: c.warnBg, borderRadius: radius.card }]}>
      <Ikon navn="ingenDekning" farge={c.warn} str={28} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.warn, fontSize: 18, fontWeight: "700" }}>{DEKNINGSTEKST[dekning]}</Text>
        <Text style={{ color: c.text, fontSize: 15 }}>Du kan jobbe videre. Alt lagres og sendes når du har dekning.</Text>
      </View>
    </View>
  );
}

/** Lite merke som alltid viser om det er dekning, i grønt eller gult. */
export function DekningMerke() {
  const { c } = useTheme();
  const { dekning } = useTur();
  const ok = dekning === "ok";
  const farge = ok ? c.ok : c.warn;
  return (
    <View accessible accessibilityLabel={DEKNINGSTEKST[dekning]} style={styles.merke}>
      <Ikon navn={ok ? "dekning" : "ingenDekning"} farge={farge} str={ok ? 18 : 24} />
      <Text style={{ color: farge, fontSize: ok ? 15 : 18, fontWeight: ok ? "600" : "700" }}>{DEKNINGSTEKST[dekning]}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  stripe: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14, paddingHorizontal: 16, marginBottom: 8 },
  merke: { flexDirection: "row", alignItems: "center", gap: 6 },
});
