// Maskiner og kjøretøy: telleren, og om service eller EU-kontroll nærmer seg. Virker uten dekning.
import { router } from "expo-router";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ikon } from "../components/Ikon";
import { maskinMerker } from "../lib/maskin";
import { useMaskiner } from "../lib/useMaskiner";
import { useTheme } from "../lib/theme";

export default function Maskiner() {
  const { c, radius, size } = useTheme();
  const { maskiner, laster, oppfrisk } = useMaskiner();

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={styles.topp}>
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
          <Text style={{ color: c.link, fontSize: 17 }}>Tilbake</Text>
        </Pressable>
        <Text style={[styles.tittel, { color: c.text }]}>Maskiner</Text>
      </View>
      <FlatList
        data={maskiner}
        keyExtractor={(m) => m.id}
        contentContainerStyle={{ padding: 16, gap: 8 }}
        refreshControl={<RefreshControl refreshing={laster} onRefresh={oppfrisk} />}
        ListEmptyComponent={
          <Text style={{ color: c.muted, fontSize: 16, textAlign: "center", marginTop: 32 }}>
            {laster ? "Henter maskiner …" : "Ingen maskiner er lagt inn. Driftsleder legger dem inn på web."}
          </Text>
        }
        renderItem={({ item: m }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: "/maskin", params: { id: m.id } })}
            style={[styles.rad, { backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.card, minHeight: size.touchTarget }]}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.radTittel, { color: c.text }]}>{m.name}</Text>
              <Text style={{ color: c.muted, fontSize: 15 }}>
                {[m.reg_number, m.meter_value != null ? `${m.meter_value} ${m.meter_unit === "km" ? "km" : "t"}` : null, m.driver_name]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              <View style={{ flexDirection: "row", gap: 8, marginTop: 4, flexWrap: "wrap" }}>
                {maskinMerker(m).map((mk) => (
                  <Text key={mk.tekst} style={[styles.merke, { color: mk.forfalt ? c.crit : c.text, backgroundColor: mk.forfalt ? c.critBg : c.warnBg }]}>
                    {mk.tekst}
                  </Text>
                ))}
              </View>
            </View>
            <Ikon navn="hopp" farge={c.muted} str={18} />
          </Pressable>
        )}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  topp: { paddingHorizontal: 16, paddingTop: 4, gap: 2 },
  tittel: { fontSize: 28, fontWeight: "700" },
  rad: { borderWidth: 1, padding: 14, flexDirection: "row", alignItems: "center", gap: 12 },
  radTittel: { fontSize: 17, fontWeight: "600" },
  merke: { fontSize: 13, fontWeight: "600", paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, overflow: "hidden" },
});
