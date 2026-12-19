// Valget øverst i «Meld»: avvik, uønsket hendelse (HMS-modulen) eller behov (vedlikeholdsmodulen), så én knapp
// på startskjermen dekker alle. Vises bare når man kommer fra «Meld» og minst to valg finnes.
import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTheme } from "../lib/theme";

export function MeldValg({ valgt, hms = false, ved = false }: { valgt: "avvik" | "hendelse" | "behov"; hms?: boolean; ved?: boolean }) {
  const { c, radius, size } = useTheme();
  const valg = [
    { id: "avvik", tekst: "Avvik", til: "/avvik" },
    ...(hms ? [{ id: "hendelse", tekst: "Hendelse", til: "/hendelse" } as const] : []),
    ...(ved ? [{ id: "behov", tekst: "Behov", til: "/behov" } as const] : []),
  ] as const;
  if (valg.length < 2) return null;
  return (
    <View style={styles.rad}>
      {valg.map((v) => {
        const på = v.id === valgt;
        return (
          <Pressable
            key={v.id}
            accessibilityRole="radio"
            accessibilityState={{ selected: på }}
            onPress={() => !på && router.replace({ pathname: v.til, params: { meld: "1", hms: hms ? "1" : "", ved: ved ? "1" : "" } })}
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
