// Fanen «Oppgaver»: egne og ufordelte oppgaver, de med kortest frist øverst. Virker uten dekning.
import type { Schemas } from "@spjelkdrift/api";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ikon } from "../../components/Ikon";
import { Gruppe, OppgaveRad } from "../../components/Liste";
import { lesNokkel } from "../../lib/lager";
import { useSession } from "../../lib/session";
import { useTheme } from "../../lib/theme";
import { useOppgaver } from "../../lib/useOppgaver";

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
        <Text style={[styles.tittel, { color: c.text }]}>Oppgaver</Text>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 8 }} refreshControl={<RefreshControl refreshing={laster} onRefresh={oppfrisk} />}>
        {aktive.length === 0 ? (
          <Text style={{ color: c.muted, fontSize: 16, textAlign: "center", marginTop: 32 }}>
            {laster ? "Henter oppgaver …" : "Ingen oppgaver nå. Dra ned for å hente på nytt."}
          </Text>
        ) : (
          <Gruppe>
            {aktive.map((o) => (
              <OppgaveRad key={o.id} o={o} />
            ))}
          </Gruppe>
        )}
      </ScrollView>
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
          onPress={() => router.push({ pathname: "/avvik", params: { meld: "1" } })}
          style={[styles.sekundar, { borderColor: c.line, borderRadius: radius.control, minHeight: size.touchTarget }]}
        >
          <Ikon navn="pluss" farge={c.text} str={20} />
          <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>Meld</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  topp: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 4 },
  tittel: { fontSize: 24, fontWeight: "700" },
  bunn: { padding: 16, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  sekundar: { borderWidth: 1, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center" },
});
