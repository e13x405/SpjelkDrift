// Mine timer: denne og forrige uke, dag for dag, med sum. Så feltarbeideren ser at timene er
// riktige før driftsleder godkjenner dem. Timer utenom oppgaver og turer føres i ny-time.tsx; retting gjøres av driftsleder på web.
import type { Schemas } from "@spjelkdrift/api";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FRAVAER } from "../lib/kjerne";
import { hent } from "../lib/sesongdrift";
import { api } from "../lib/session";
import { useTheme } from "../lib/theme";

type Time = Schemas["TimeEntry"];
type Fravaer = Schemas["Absence"];

/** Mandag i uken som inneholder `d`, som YYYY-MM-DD i lokal tid. */
function mandag(d: Date, ukerTilbake = 0): Date {
  const m = new Date(d);
  m.setHours(0, 0, 0, 0);
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7) - ukerTilbake * 7);
  return m;
}
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const varighet = (min: number) => `${Math.floor(min / 60)} t ${String(min % 60).padStart(2, "0")} min`;
const dato = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString("nb-NO", { day: "numeric", month: "short" });
const klokke = (s: string) => new Date(s).toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" });

export default function MineTimer() {
  const { c, radius } = useTheme();
  const [uke, setUke] = useState(0);
  const [timer, setTimer] = useState<Time[] | null>(null);
  const [feil, setFeil] = useState<string | null>(null);
  const [fravaer, setFravaer] = useState<Fravaer[]>([]);

  const fra = mandag(new Date(), uke);
  const til = new Date(fra);
  til.setDate(til.getDate() + 6);

  // Hentes på nytt når skjermen vises igjen, f.eks. etter «Før timer».
  useFocusEffect(
    useCallback(() => {
      let aktiv = true;
      setTimer(null);
      setFeil(null);
      setFravaer([]);
      // Ledere får alle ansattes timer uten user_id, så her ber vi alltid om bare egne.
      hent(({ signal }) => api.GET("/api/me", { signal }))
        .then((me) => {
          const query = { fra: iso(fra), til: iso(til), user_id: me.user.id };
          hent(({ signal, header }) => api.GET("/api/fravaer", { params: { header, query }, signal }))
            .then((f) => aktiv && setFravaer(f))
            .catch(() => {});
          return hent(({ signal, header }) => api.GET("/api/timer", { params: { header, query }, signal }));
        })
        .then((t) => aktiv && setTimer(t))
        .catch((e: Error) => aktiv && setFeil(e.message));
      return () => {
        aktiv = false;
      };
    }, [uke]),
  );

  const dager = new Map<string, Time[]>();
  for (const t of timer ?? []) {
    const dag = iso(new Date(t.start));
    dager.set(dag, [...(dager.get(dag) ?? []), t]);
  }
  const sum = (timer ?? []).reduce((s, t) => s + t.minutes, 0);
  const tittel = uke === 0 ? "Denne uken" : uke === 1 ? "Forrige uke" : `Uke fra ${fra.toLocaleDateString("nb-NO", { day: "numeric", month: "short" })}`;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold}>
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.tilbake}>
          <Text style={{ color: c.link, fontSize: 17 }}>Tilbake</Text>
        </Pressable>
        <Text style={[styles.tittel, { color: c.text }]}>Mine timer</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push("/ny-time")}
          style={[styles.forKnapp, { borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control }]}
        >
          <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>Før timer</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push("/ny-fravaer")}
          style={[styles.forKnapp, { borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control }]}
        >
          <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>Meld fravær</Text>
        </Pressable>

        <View style={styles.ukevalg}>
          <Pressable accessibilityRole="button" onPress={() => setUke(uke + 1)} style={styles.pil}>
            <Text style={{ color: c.link, fontSize: 16 }}>Forrige</Text>
          </Pressable>
          <View style={{ flex: 1, alignItems: "center" }}>
            <Text style={{ color: c.text, fontSize: 17, fontWeight: "700" }}>{tittel}</Text>
            <Text style={{ color: c.muted, fontSize: 15 }}>{timer ? `Sum ${varighet(sum)}` : " "}</Text>
          </View>
          <Pressable accessibilityRole="button" disabled={uke === 0} onPress={() => setUke(uke - 1)} style={styles.pil}>
            <Text style={{ color: uke === 0 ? c.line : c.link, fontSize: 16 }}>Neste</Text>
          </Pressable>
        </View>

        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        {fravaer.map((f) => (
          <View key={f.id} style={[styles.rad, { borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, marginTop: 8 }]}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{FRAVAER[f.kind]}</Text>
              <Text style={{ color: c.muted, fontSize: 14 }}>
                {dato(f.from)}
                {f.to !== f.from ? `–${dato(f.to)}` : ""}
                {f.status === "godkjent" ? " · godkjent" : " · venter på godkjenning"}
              </Text>
            </View>
            <Text style={{ color: c.text, fontSize: 16 }}>{f.weekdays} {f.weekdays === 1 ? "dag" : "dager"}</Text>
          </View>
        ))}
        {timer?.length === 0 && <Text style={{ color: c.muted, fontSize: 16, marginTop: 12 }}>Ingen timer denne uken.</Text>}

        {[...dager.entries()].map(([dag, liste]) => (
          <View key={dag} style={{ gap: 6, marginTop: 16 }}>
            <Text style={[styles.overskrift, { color: c.muted }]}>
              {new Date(`${dag}T12:00:00`).toLocaleDateString("nb-NO", { weekday: "long", day: "numeric", month: "short" })}
              {"  ·  "}
              {varighet(liste.reduce((s, t) => s + t.minutes, 0))}
            </Text>
            {liste.map((t) => (
              <View key={t.id} style={[styles.rad, { borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control }]}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>
                    {t.task_title ?? t.site_name ?? t.note ?? "Uten sted"}
                  </Text>
                  <Text style={{ color: c.muted, fontSize: 14 }}>
                    {klokke(t.start)}–{klokke(t.end)}
                    {t.status === "godkjent" ? " · godkjent" : ""}
                  </Text>
                </View>
                <Text style={{ color: c.text, fontSize: 16 }}>{varighet(t.minutes)}</Text>
              </View>
            ))}
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 4 },
  tilbake: { minHeight: 48, justifyContent: "center" },
  tittel: { fontSize: 26, fontWeight: "700" },
  forKnapp: { minHeight: 48, borderWidth: 1, justifyContent: "center", alignItems: "center", marginTop: 8 },
  ukevalg: { flexDirection: "row", alignItems: "center", marginTop: 12 },
  pil: { minHeight: 48, minWidth: 64, justifyContent: "center", alignItems: "center" },
  overskrift: { fontSize: 12, fontWeight: "700", letterSpacing: 0.7, textTransform: "uppercase" },
  rad: { borderWidth: 1, padding: 12, flexDirection: "row", alignItems: "center", gap: 12 },
  merknad: { padding: 12, fontSize: 15, marginTop: 12 },
});
