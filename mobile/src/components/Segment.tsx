// Valg mellom to eller tre ting på samme linje, som segmentkontrollen i iOS: grått spor, og en lys flate på det valgte.
import * as Haptics from "expo-haptics";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTheme } from "../lib/theme";

type Props<T extends string> = {
  valg: { verdi: T; navn: string; etikett?: string }[];
  valgt: T;
  onVelg: (v: T) => void;
  /** Oppå et kart trenger sporet en hel flate bak seg. */
  paaKart?: boolean;
};

export function Segment<T extends string>({ valg, valgt, onVelg, paaKart }: Props<T>) {
  const { c, radius, scheme } = useTheme();
  // I mørkt er den valgte flaten lysere enn sporet, som i iOS.
  const flate = scheme === "dark" ? c.line : c.surface;
  return (
    <View style={[styles.spor, { backgroundColor: paaKart && scheme === "dark" ? c.surface : c.raised, borderRadius: radius.control }]}>
      {valg.map((v) => (
        <Pressable
          key={v.verdi}
          accessibilityRole="radio"
          accessibilityState={{ selected: v.verdi === valgt }}
          accessibilityLabel={v.etikett ?? v.navn}
          // Ser lav ut, men treffflaten er minst 48.
          hitSlop={{ top: 8, bottom: 8 }}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => {});
            onVelg(v.verdi);
          }}
          style={[styles.felt, !paaKart && { flex: 1 }, { borderRadius: radius.control - 3 }, v.verdi === valgt && { backgroundColor: flate }]}
        >
          <Text style={{ color: c.text, fontSize: 15, fontWeight: v.verdi === valgt ? "600" : "400" }} numberOfLines={1}>{v.navn}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  spor: { flexDirection: "row", padding: 3 },
  felt: { minHeight: 38, paddingHorizontal: 14, alignItems: "center", justifyContent: "center" },
});
