// Sier fra når posisjonen er feil innstilt, så deler av turen (eller hele) ikke blir registrert.
// Trykk åpner skjermen som viser hvordan det rettes. Borte når alt er riktig.
import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { hvaErFeil, type Tilgang } from "../lib/posisjonstilgang";
import { useTheme } from "../lib/theme";
import { Ikon } from "./Ikon";

/** `liten` er til kortet over kartet på turskjermen, der plassen er knapp. */
export function PosisjonVarsel({ tilgang, liten }: { tilgang: Tilgang | null; liten?: boolean }) {
  const { c, radius, size } = useTheme();
  const feil = tilgang && hvaErFeil(tilgang);
  if (!feil) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${feil.tittel}. ${feil.tekst} Rett opp`}
      onPress={() => router.push("/posisjon")}
      style={({ pressed }) => [
        liten ? { minHeight: size.touchTarget, justifyContent: "center" } : [styles.kort, { backgroundColor: c.warnBg, borderRadius: radius.card }],
        { opacity: pressed ? 0.7 : 1 },
      ]}
    >
      {!liten && <Ikon navn="avvik" farge={c.warn} str={28} />}
      <View style={!liten && { flex: 1 }}>
        <Text style={{ color: c.warn, fontSize: liten ? 15 : 18, fontWeight: "700" }}>{feil.tittel}</Text>
        {!liten && <Text style={{ color: c.text, fontSize: 15 }}>{feil.tekst}</Text>}
        <Text style={{ color: c.link, fontSize: liten ? 15 : 16, fontWeight: "600", marginTop: liten ? 0 : 4 }}>Rett opp</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  kort: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14, paddingHorizontal: 16, marginBottom: 8 },
});
