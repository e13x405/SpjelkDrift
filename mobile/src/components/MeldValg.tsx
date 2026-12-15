// Valget øverst i «Meld»: avvik eller uønsket hendelse, så én knapp på startskjermen dekker begge.
// Vises bare når man kommer fra «Meld» og HMS-modulen er på.
import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTheme } from "../lib/theme";

export function MeldValg({ valgt }: { valgt: "avvik" | "hendelse" }) {
  const { c, radius, size } = useTheme();
  const valg = [
    { id: "avvik", tekst: "Avvik", til: "/avvik" },
    { id: "hendelse", tekst: "Uønsket hendelse", til: "/hendelse" },
  ] as const;
  return (
    <View style={styles.rad}>
      {valg.map((v) => {
        const på = v.id === valgt;
        return (
          <Pressable
            key={v.id}
            accessibilityRole="radio"
            accessibilityState={{ selected: på }}
            onPress={() => !på && router.replace({ pathname: v.til, params: { meld: "1", hms: "1" } })}
            style={[
              styles.valg,
              { borderRadius: radius.control, minHeight: size.touchTarget, borderColor: på ? c.text : c.line, backgroundColor: på ? c.accentBg : c.surface },
            ]}
          >
            <Text style={{ color: c.text, fontSize: 16, fontWeight: på ? "700" : "500" }}>{v.tekst}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  rad: { flexDirection: "row", gap: 8, marginTop: 4 },
  valg: { flex: 1, borderWidth: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 8 },
});
