// Viser beskjeden fra lib/melding nederst på skjermen, over hovedknappen. Ligger i rot-layouten.
// På kartet står den øverst («topp»), og går klar av knappene til høyre.
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { lukkMelding, useMelding } from "../lib/melding";
import { useTheme } from "../lib/theme";
import { Ikon } from "./Ikon";

export function MeldingsLinje() {
  const m = useMelding();
  const { c, radius, size } = useTheme();
  const inn = useSafeAreaInsets();
  if (!m) return null;
  const venter = m.tone === "venter";
  return (
    <View
      pointerEvents="box-none"
      style={[styles.ramme, m.plass === "topp" ? { top: inn.top + 112, right: 12 + size.touchTarget + 10 } : { bottom: Math.max(inn.bottom, 12) + 96 }]}
    >
      <View
        accessibilityLiveRegion="polite"
        style={[styles.boks, { backgroundColor: c.text, borderRadius: radius.card }]}
      >
        <Ikon navn={venter ? "klokke" : "hake"} farge={c.bg} str={20} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.bg, fontSize: 16, fontWeight: "600" }}>{m.tekst}</Text>
          {!!m.undertekst && <Text style={{ color: c.bg, fontSize: 14, opacity: 0.8 }}>{m.undertekst}</Text>}
        </View>
        {m.valg && (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              const gjor = m.valg!.gjor;
              lukkMelding();
              gjor();
            }}
            style={{ minHeight: size.touchTarget, minWidth: size.touchTarget, justifyContent: "center", paddingHorizontal: 8 }}
          >
            <Text style={{ color: c.bg, fontSize: 16, fontWeight: "700", textDecorationLine: "underline" }}>{m.valg.tekst}</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  ramme: { position: "absolute", left: 12, right: 12 },
  boks: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, paddingLeft: 16, paddingRight: 8 },
});
