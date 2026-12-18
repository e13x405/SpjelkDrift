// Tynn stripe som sier fra når telefonen ikke har dekning, og at det man gjør lagres og sendes senere.
// Vises øverst på skjermer der man registrerer noe. Ingenting å trykke på; den forsvinner når dekningen er tilbake.
import { StyleSheet, Text, View } from "react-native";
import { useTheme } from "../lib/theme";
import { useTur } from "../lib/tur";
import { Ikon } from "./Ikon";

export function NettBanner() {
  const { c, radius } = useTheme();
  const { tilkoblet, ventende } = useTur();
  if (tilkoblet) return null;
  return (
    <View accessibilityRole="alert" style={[styles.stripe, { backgroundColor: c.warnBg, borderRadius: radius.control }]}>
      <Ikon navn="klokke" farge={c.warn} str={18} />
      <Text style={{ color: c.warn, fontSize: 15, fontWeight: "600", flex: 1 }}>
        Ingen dekning. Du kan jobbe videre, alt lagres og sendes når du har dekning{ventende > 0 ? ` (${ventende} venter)` : ""}.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  stripe: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, paddingHorizontal: 12, marginBottom: 8 },
});
