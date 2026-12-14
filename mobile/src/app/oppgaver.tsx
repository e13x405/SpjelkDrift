// Oppgavelisten: egne og ufordelte oppgaver, de med kortest frist øverst. Virker uten dekning.
import type { Schemas } from "@spjelkdrift/api";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ikon } from "../components/Ikon";
import { lesNokkel } from "../lib/lager";
import { useSession } from "../lib/session";
import { useTheme } from "../lib/theme";
import { frist, useOppgaver } from "../lib/useOppgaver";

export default function Oppgaver() {
  const { c, radius, size } = useTheme();
  const { oppgaver, laster, oppfrisk } = useOppgaver();
  const aktive = oppgaver.filter((o) => o.status === "apen" || o.status === "pagar");
  const { orgId } = useSession();
  const [leder, setLeder] = useState(false);

  // Rollen fra sist startskjermen hadde kontakt, så knappen vises også uten dekning.
  useEffect(() => {
    void lesNokkel<Schemas["MeResponse"]>("meg").then((me) => {
      const rolle = me?.organizations.find((o) => o.organization_id === orgId)?.role;
      setLeder(rolle === "administrator" || rolle === "driftsleder");
    });
  }, [orgId]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={styles.topp}>
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
          <Text style={{ color: c.link, fontSize: 17 }}>Tilbake</Text>
        </Pressable>
        <Text style={[styles.tittel, { color: c.text }]}>Oppgaver</Text>
      </View>
      <FlatList
        data={aktive}
        keyExtractor={(o) => o.id}
        contentContainerStyle={{ padding: 16, gap: 8 }}
        refreshControl={<RefreshControl refreshing={laster} onRefresh={oppfrisk} />}
        ListEmptyComponent={
          <Text style={{ color: c.muted, fontSize: 16, textAlign: "center", marginTop: 32 }}>
            {laster ? "Henter oppgaver …" : "Ingen oppgaver nå. Dra ned for å hente på nytt."}
          </Text>
        }
        renderItem={({ item: o }) => {
          const f = frist(o.due_date);
          const sted = [o.site_name, o.object_name].filter(Boolean).join(" · ");
          return (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push({ pathname: "/oppgave/[id]", params: { id: o.id } })}
              style={[styles.rad, { backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.card, minHeight: size.touchTarget }]}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.radTittel, { color: c.text }]}>{o.title}</Text>
                {!!sted && <Text style={{ color: c.muted, fontSize: 15 }}>{sted}</Text>}
                <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>
                  {f && (
                    <Text style={[styles.merke, { color: f.over ? c.crit : c.muted, backgroundColor: f.over ? c.critBg : c.bg }]}>{f.tekst}</Text>
                  )}
                  {o.status === "pagar" && <Text style={[styles.merke, { color: c.text, backgroundColor: c.accentBg }]}>Pågår</Text>}
                  {o.checklist.length > 0 && <Text style={[styles.merke, { color: c.muted, backgroundColor: c.bg }]}>{o.checklist.length} punkter</Text>}
                </View>
              </View>
              <Ikon navn="hopp" farge={c.muted} str={18} />
            </Pressable>
          );
        }}
      />
      <View style={[styles.bunn, { borderColor: c.line }]}>
        {leder && (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push("/ny-oppgave")}
            style={[styles.sekundar, { borderColor: c.line, borderRadius: radius.control, minHeight: size.touchTarget }]}
          >
            <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>Ny oppgave</Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push("/avvik")}
          style={[styles.sekundar, { borderColor: c.line, borderRadius: radius.control, minHeight: size.touchTarget }]}
        >
          <Ikon navn="avvik" farge={c.text} str={20} />
          <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>Meld avvik</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  topp: { paddingHorizontal: 16, paddingTop: 4, gap: 2 },
  tittel: { fontSize: 28, fontWeight: "700" },
  rad: { borderWidth: 1, padding: 14, flexDirection: "row", alignItems: "center", gap: 12 },
  radTittel: { fontSize: 17, fontWeight: "600" },
  merke: { fontSize: 13, fontWeight: "600", paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, overflow: "hidden" },
  bunn: { padding: 16, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  sekundar: { borderWidth: 1, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center" },
});
