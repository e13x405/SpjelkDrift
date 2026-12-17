// Det som hører til et punkt med avvik: hva som er feil, bilde og om det ble fikset på stedet.
// Holdt så enkelt som mulig: ett felt med kamera ved siden av, og én bryter. Standard er «må følges opp».
import { StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useTheme } from "../lib/theme";
import { BildeRad, Kameraknapp } from "./Bilder";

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
      <View style={[styles.rad, { minHeight: size.touchTarget }]}>
        <Text style={{ color: c.text, fontSize: 16, flex: 1 }}>Fikset på stedet</Text>
        <Switch
          accessibilityLabel="Fikset på stedet"
          value={fikset}
          onValueChange={settFikset}
          trackColor={{ true: c.ok, false: c.line }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  rad: { flexDirection: "row", alignItems: "center", gap: 8 },
  felt: { flex: 1, minWidth: 0, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, fontSize: 17 },
});
