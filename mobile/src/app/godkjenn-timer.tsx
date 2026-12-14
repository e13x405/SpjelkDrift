// Godkjenn timer: driftsleder ser ugodkjente timer for de siste fire ukene, gruppert per ansatt,
// og godkjenner én og én eller alle for en ansatt. Retting gjøres fortsatt på web.
import type { Schemas } from "@spjelkdrift/api";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { hent } from "../lib/sesongdrift";
import { api } from "../lib/session";
import { useTheme } from "../lib/theme";

type Time = Schemas["TimeEntry"];

const UKER = 4;
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const varighet = (min: number) => `${Math.floor(min / 60)} t ${String(min % 60).padStart(2, "0")} min`;
const klokke = (s: string) => new Date(s).toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" });
const dag = (s: string) => new Date(s).toLocaleDateString("nb-NO", { weekday: "short", day: "numeric", month: "short" });

export default function GodkjennTimer() {
  const { c, radius } = useTheme();
  const [timer, setTimer] = useState<Time[] | null>(null);
  const [feil, setFeil] = useState<string | null>(null);
  const [opptatt, setOpptatt] = useState<Set<string>>(new Set());

  useEffect(() => {
    const fra = new Date();
    fra.setDate(fra.getDate() - UKER * 7);
    hent(({ signal, header }) =>
      api.GET("/api/timer", { params: { header, query: { fra: iso(fra), til: iso(new Date()) } }, signal }),
    )
      .then((t) => setTimer(t.filter((x) => x.status !== "godkjent")))
      .catch((e: Error) => setFeil(e.message));
  }, []);

  async function godkjenn(ider: string[]) {
    setFeil(null);
    setOpptatt((o) => new Set([...o, ...ider]));
    const ferdige: string[] = [];
    try {
      for (const id of ider) {
        await hent(({ signal, header }) =>
          api.POST("/api/timer/{id}/godkjenn", { params: { header, path: { id } }, signal }),
        );
        ferdige.push(id);
      }
    } catch (e) {
      setFeil((e as Error).message);
    } finally {
      setTimer((t) => t?.filter((x) => !ferdige.includes(x.id)) ?? null);
      setOpptatt((o) => new Set([...o].filter((id) => !ider.includes(id))));
    }
  }

  const perAnsatt = new Map<string, Time[]>();
  for (const t of timer ?? []) perAnsatt.set(t.user_name, [...(perAnsatt.get(t.user_name) ?? []), t]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold}>
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.tilbake}>
          <Text style={{ color: c.link, fontSize: 17 }}>Tilbake</Text>
        </Pressable>
        <Text style={[styles.tittel, { color: c.text }]}>Godkjenn timer</Text>
        <Text style={{ color: c.muted, fontSize: 15 }}>Ugodkjente timer de siste {UKER} ukene. Rett timer på web.</Text>

        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        {!timer && !feil && <ActivityIndicator style={{ marginTop: 24 }} color={c.muted} />}
        {timer?.length === 0 && <Text style={{ color: c.muted, fontSize: 16, marginTop: 16 }}>Alle timer er godkjent.</Text>}

        {[...perAnsatt.entries()].map(([navn, liste]) => {
          const ider = liste.map((t) => t.id);
          const alleOpptatt = ider.every((id) => opptatt.has(id));
          return (
            <View key={navn} style={{ gap: 6, marginTop: 20 }}>
              <View style={styles.hode}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: c.text, fontSize: 18, fontWeight: "700" }}>{navn}</Text>
                  <Text style={{ color: c.muted, fontSize: 14 }}>
                    {liste.length} {liste.length === 1 ? "time" : "timer"} · {varighet(liste.reduce((s, t) => s + t.minutes, 0))}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  disabled={alleOpptatt}
                  onPress={() => godkjenn(ider)}
                  style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, opacity: alleOpptatt ? 0.5 : 1 }]}
                >
                  <Text style={{ color: c.onAction, fontSize: 16, fontWeight: "700" }}>Godkjenn alle</Text>
                </Pressable>
              </View>
              {liste.map((t) => (
                <View key={t.id} style={[styles.rad, { borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>
                      {t.task_title ?? t.site_name ?? t.note ?? "Uten sted"}
                    </Text>
                    <Text style={{ color: c.muted, fontSize: 14 }}>
                      {dag(t.start)} · {klokke(t.start)}–{klokke(t.end)} · {varighet(t.minutes)}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Godkjenn ${varighet(t.minutes)} for ${navn}`}
                    disabled={opptatt.has(t.id)}
                    onPress={() => godkjenn([t.id])}
                    style={[styles.liten, { borderColor: c.line, borderRadius: radius.control }]}
                  >
                    <Text style={{ color: opptatt.has(t.id) ? c.muted : c.link, fontSize: 15, fontWeight: "600" }}>Godkjenn</Text>
                  </Pressable>
                </View>
              ))}
            </View>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 4, paddingBottom: 32 },
  tilbake: { minHeight: 48, justifyContent: "center" },
  tittel: { fontSize: 26, fontWeight: "700" },
  hode: { flexDirection: "row", alignItems: "center", gap: 12 },
  knapp: { minHeight: 48, paddingHorizontal: 16, justifyContent: "center" },
  rad: { borderWidth: 1, padding: 12, flexDirection: "row", alignItems: "center", gap: 12 },
  liten: { minHeight: 48, paddingHorizontal: 12, justifyContent: "center", borderWidth: 1 },
  merknad: { padding: 12, fontSize: 15, marginTop: 12 },
});
