// Avvik du skal rette: de du er ansvarlig for (alle åpne for driftsleder). Virker uten dekning.
import { router } from "expo-router";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ikon } from "../components/Ikon";
import { useAvvik } from "../lib/useAvvik";
import { useTheme } from "../lib/theme";
import { frist } from "../lib/useOppgaver";

export default function ApneAvvik() {
  const { c, radius, size } = useTheme();
  const { avvik, laster, oppfrisk } = useAvvik();
  const mine = avvik.filter((a) => a.can_close);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={styles.topp}>
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
          <Text style={{ color: c.link, fontSize: 17 }}>Tilbake</Text>
        </Pressable>
        <Text style={[styles.tittel, { color: c.text }]}>Avvik å rette</Text>
      </View>
      <FlatList
        data={mine}
        keyExtractor={(a) => a.id}
        contentContainerStyle={{ padding: 16, gap: 8 }}
        refreshControl={<RefreshControl refreshing={laster} onRefresh={oppfrisk} />}
        ListEmptyComponent={
          <Text style={{ color: c.muted, fontSize: 16, textAlign: "center", marginTop: 32 }}>
            {laster ? "Henter avvik …" : "Ingen avvik å rette. Dra ned for å hente på nytt."}
          </Text>
        }
        renderItem={({ item: a }) => {
          const f = frist(a.due_date);
          const sted = [a.site_name, a.object_name].filter(Boolean).join(" · ");
          return (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push({ pathname: "/lukk-avvik", params: { id: a.id } })}
              style={[styles.rad, { backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.card, minHeight: size.touchTarget }]}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.radTittel, { color: c.text }]}>{a.title}</Text>
                {!!sted && <Text style={{ color: c.muted, fontSize: 15 }}>{sted}</Text>}
                <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>
                  {a.severity === "hoy" && <Text style={[styles.merke, { color: c.crit, backgroundColor: c.critBg }]}>Høy</Text>}
                  {f && (
                    <Text style={[styles.merke, { color: f.over ? c.crit : c.muted, backgroundColor: f.over ? c.critBg : c.bg }]}>{f.tekst}</Text>
                  )}
                </View>
              </View>
              <Ikon navn="hopp" farge={c.muted} str={18} />
            </Pressable>
          );
        }}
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
