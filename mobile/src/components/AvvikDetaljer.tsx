// Det som hører til et punkt med avvik: hva som er feil, bilde og om det ble fikset på stedet.
// Holdt så enkelt som mulig: ett felt med kamera ved siden av, og én knapp «Fikset på stedet» som får hake
// når den er trykket. Uten hake må avviket følges opp.
import * as Haptics from "expo-haptics";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTheme } from "../lib/theme";
import { BildeRad, Kameraknapp } from "./Bilder";
import { Ikon } from "./Ikon";

type Props = {
  notat: string;
  settNotat: (t: string) => void;
  bilder: string[];
  settBilder: (b: string[]) => void;
  fikset: boolean;
  settFikset: (f: boolean) => void;
};

export function AvvikDetaljer({ notat, settNotat, bilder, settBilder, fikset, settFikset }: Props) {
  const { c, radius, size } = useTheme();
  return (
    <View style={{ gap: 10 }}>
      <View style={styles.rad}>
        <TextInput
          value={notat}
          onChangeText={settNotat}
          placeholder="Hva er feil? (valgfritt)"
          placeholderTextColor={c.muted}
          style={[styles.felt, { color: c.text, borderColor: c.line, backgroundColor: c.bg, borderRadius: radius.control, minHeight: size.touchTarget }]}
        />
        <Kameraknapp bilder={bilder} endre={settBilder} />
      </View>
      <BildeRad bilder={bilder} endre={settBilder} />
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: fikset }}
        onPress={() => {
          void Haptics.selectionAsync().catch(() => {});
          settFikset(!fikset);
        }}
        style={[
          styles.fikset,
          { minHeight: size.touchTarget, borderRadius: radius.control, borderColor: fikset ? c.ok : c.line, backgroundColor: fikset ? c.okBg : c.bg },
        ]}
      >
        <View style={[styles.boks, { borderColor: fikset ? c.ok : c.muted, backgroundColor: fikset ? c.ok : "transparent" }]}>
          {fikset && <Ikon navn="hake" farge={c.bg} str={14} />}
        </View>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>Fikset på stedet</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  rad: { flexDirection: "row", alignItems: "center", gap: 8 },
  fikset: { borderWidth: 1, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, alignSelf: "flex-start" },
  boks: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  felt: { flex: 1, minWidth: 0, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, fontSize: 17 },
});
