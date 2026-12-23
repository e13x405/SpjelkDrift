// Sier tydelig fra når telefonen ikke får sendt, og at det man gjør lagres og sendes senere.
// Vises øverst på skjermer der man registrerer noe. Ingenting å trykke på; den forsvinner når dekningen er tilbake.
import { StyleSheet, Text, View } from "react-native";
import { DEKNINGSTEKST } from "../lib/kontakt";
import { useTheme } from "../lib/theme";
import { useTur } from "../lib/tur";
import { Ikon } from "./Ikon";

export function NettBanner() {
  const { c, radius } = useTheme();
  const { dekning, tilkoblet } = useTur();
  if (tilkoblet) return null;
  return (
    <View accessibilityRole="alert" style={[styles.stripe, { backgroundColor: c.warnBg, borderCurve: "continuous", borderRadius: radius.card }]}>
      <Ikon navn="ingenDekning" farge={c.warn} str={28} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.warn, fontSize: 18, fontWeight: "700" }}>{DEKNINGSTEKST[dekning]}</Text>
        <Text style={{ color: c.text, fontSize: 15 }}>Du kan jobbe videre. Alt lagres og sendes når du har dekning.</Text>
      </View>
    </View>
  );
}

/** Lite merke som alltid viser om det er dekning, i grønt eller gult, med færre streker når den er svak. */
export function DekningMerke() {
  const { c } = useTheme();
  const { dekning, tilkoblet: ok } = useTur();
  const farge = dekning === "ok" ? c.ok : c.warn;
  return (
    <View accessible accessibilityLabel={DEKNINGSTEKST[dekning]} style={styles.merke}>
      <Ikon navn={dekning === "ok" ? "dekning" : ok ? "svakDekning" : "ingenDekning"} farge={farge} str={ok ? 18 : 24} />
      <Text style={{ color: farge, fontSize: ok ? 15 : 18, fontWeight: ok ? "600" : "700" }}>{DEKNINGSTEKST[dekning]}</Text>
    </View>
  );
}

export type GpsStatus = "god" | "svak" | "soker" | "borte";
const GPSTEKST: Record<GpsStatus, string> = { god: "GPS", svak: "Svak GPS", soker: "Søker GPS", borte: "Ingen GPS" };

/** Det samme for GPS-en, etter hvor mange meter telefonen sier at den kan bomme. */
export function GpsMerke({ status }: { status: GpsStatus }) {
  const { c } = useTheme();
  const god = status === "god";
  const farge = god ? c.ok : c.warn;
  return (
    <View accessible accessibilityLabel={god ? "God GPS" : GPSTEKST[status]} style={styles.merke}>
      <Ikon navn="folg" farge={farge} str={18} />
      <Text style={{ color: farge, fontSize: 15, fontWeight: god ? "600" : "700" }}>{GPSTEKST[status]}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  stripe: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14, paddingHorizontal: 16, marginBottom: 8 },
  merke: { flexDirection: "row", alignItems: "center", gap: 6 },
});
