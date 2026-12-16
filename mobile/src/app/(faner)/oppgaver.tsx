// Fanen «Oppgaver»: egne og ufordelte oppgaver, de med kortest frist øverst. Virker uten dekning.
import type { Schemas } from "@spjelkdrift/api";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Knapp } from "../../components/Knapp";
import { Gruppe, GruppeTittel, OppgaveRad, Tom } from "../../components/Liste";
import { lesNokkel } from "../../lib/lager";
import { useSession } from "../../lib/session";
import { useTheme } from "../../lib/theme";
import type { Oppgave } from "../../lib/kjerne";
import { frist, useOppgaver } from "../../lib/useOppgaver";

/** Delt i «Over frist», «I dag», «Senere» og «Uten frist», så det som haster står øverst. */
function grupper(liste: Oppgave[]) {
  const ut: { tittel: string; oppgaver: Oppgave[] }[] = [
    { tittel: "Over frist", oppgaver: [] },
    { tittel: "I dag", oppgaver: [] },
    { tittel: "Senere", oppgaver: [] },
    { tittel: "Uten frist", oppgaver: [] },
  ];
  for (const o of liste) {
    const f = frist(o.due_date);
    const i = !f ? 3 : f.over ? 0 : f.tekst === "I dag" || o.status === "pagar" ? 1 : 2;
    ut[i].oppgaver.push(o);
  }
  return ut.filter((g) => g.oppgaver.length > 0);
}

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
          laster ? null : <Tom ikon="hake" tittel="Ingen oppgaver nå" tekst="Dra ned for å hente på nytt." />
        ) : (
          grupper(aktive).map((g) => (
            <View key={g.tittel}>
              <GruppeTittel>{g.tittel}</GruppeTittel>
              <Gruppe>
                {g.oppgaver.map((o) => (
                  <OppgaveRad key={o.id} o={o} />
                ))}
              </Gruppe>
            </View>
          ))
        )}
      </ScrollView>
      <View style={[styles.bunn, { borderColor: c.line }]}>
        {leder && <Knapp variant="sekundar" tekst="Ny oppgave" onPress={() => router.push("/ny-oppgave")} />}
        <Knapp variant="sekundar" tekst="Meld" ikon="pluss" onPress={() => router.push({ pathname: "/avvik", params: { meld: "1" } })} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  topp: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 4 },
  tittel: { fontSize: 24, fontWeight: "600", letterSpacing: -0.4 },
  bunn: { padding: 16, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  sekundar: { borderWidth: 1, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center" },
});
