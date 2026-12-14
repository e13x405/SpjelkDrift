// Et utkall: meldingen fra driftsleder, hvilken rode eller hvilke steder, og «Ja, jeg drar» / «Kan ikke».
// Lederen ser svarene her. Svaret går i køen, så det kommer fram selv med dårlig dekning.
import type { Schemas } from "@spjelkdrift/api";
import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { svarUtkall } from "../../lib/kjerne";
import * as lager from "../../lib/lager";
import { hent } from "../../lib/sesongdrift";
import { api } from "../../lib/session";
import { synkNa } from "../../lib/synk";
import { useTheme } from "../../lib/theme";

type Utkall = Schemas["Callout"];

const klokke = (s: string) => new Date(s).toLocaleString("nb-NO", { weekday: "short", hour: "2-digit", minute: "2-digit" });
const ORD = { venter: "Ikke svart", ja: "Drar", nei: "Kan ikke" } as const;

export default function UtkallSkjerm() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c, radius, size } = useTheme();
  const [u, setU] = useState<Utkall | null>(null);
  const [meg, setMeg] = useState<string | null>(null);
  const [lokalt, setLokalt] = useState<"ja" | "nei" | null>(null);
  const [feil, setFeil] = useState<string | null>(null);

  useEffect(() => {
    void lager.lesNokkel<Schemas["MeResponse"]>("meg").then((m) => setMeg(m?.user.id ?? null));
    hent(({ signal, header }) => api.GET("/api/utkall", { params: { header }, signal }))
      .then((liste) => {
        const funnet = liste.find((x) => x.id === id);
        if (funnet) setU(funnet);
        else setFeil("Fant ikke utkallet. Det kan være eldre enn i går.");
      })
      .catch((e: Error) => setFeil(e.message));
  }, [id]);

  async function svar(answer: "ja" | "nei") {
    setLokalt(answer);
    await svarUtkall(id, answer);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    void synkNa();
    // Ja: rett til startskjermen, der turen startes.
    if (answer === "ja") router.replace("/");
  }

  const mitt = u?.answers.find((a) => a.user_id === meg);
  const andre = u?.answers.filter((a) => a.user_id !== meg) ?? [];
  const mittSvar = lokalt ?? mitt?.answer ?? null;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold}>
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
          <Text style={{ color: c.link, fontSize: 17 }}>Tilbake</Text>
        </Pressable>
        <Text style={[styles.tittel, { color: c.text }]}>{u?.route_name ? `Utkall: ${u.route_name}` : "Utkall"}</Text>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        {u && (
          <>
            <Text style={{ color: c.muted, fontSize: 15 }}>
              {[u.created_by_name, klokke(u.created_at)].filter(Boolean).join(" · ")}
            </Text>
            <Text style={{ color: c.text, fontSize: 20, marginTop: 8 }}>{u.message}</Text>
            {u.site_names.length > 0 && <Text style={{ color: c.muted, fontSize: 16, marginTop: 8 }}>{u.site_names.join(", ")}</Text>}
            {mittSvar && mittSvar !== "venter" && (
              <Text style={{ color: c.text, fontSize: 16, marginTop: 12 }}>Du har svart: {ORD[mittSvar]}</Text>
            )}
            {andre.length > 0 && (
              <View style={{ marginTop: 16, gap: 6 }}>
                <Text style={[styles.overskrift, { color: c.muted }]}>Svar</Text>
                {andre.map((a) => (
                  <View key={a.user_id} style={[styles.rad, { borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control }]}>
                    <Text style={{ color: c.text, fontSize: 16, flex: 1 }}>{a.name}</Text>
                    <Text style={{ color: a.answer === "nei" ? c.crit : a.answer === "ja" ? c.text : c.muted, fontSize: 15, fontWeight: "600" }}>
                      {ORD[a.answer]}
                      {a.answered_at ? ` ${new Date(a.answered_at).toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" })}` : ""}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </>
        )}
      </ScrollView>

      {(mitt || !u) && (
        <View style={[styles.bunn, { borderColor: c.line }]}>
          <Pressable
            accessibilityRole="button"
            onPress={() => void svar("ja")}
            style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton + 4 }]}
          >
            <Text style={[styles.knappTekst, { color: c.onAction }]}>Ja, jeg drar</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => void svar("nei")}
            style={[styles.sekundar, { borderColor: c.line, borderRadius: radius.control, minHeight: size.touchTarget }]}
          >
            <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>Kan ikke</Text>
          </Pressable>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 4 },
  tittel: { fontSize: 26, fontWeight: "700" },
  overskrift: { fontSize: 12, fontWeight: "700", letterSpacing: 0.7, textTransform: "uppercase" },
  rad: { borderWidth: 1, padding: 12, flexDirection: "row", alignItems: "center", gap: 12 },
  merknad: { padding: 12, fontSize: 15, marginTop: 8 },
  bunn: { padding: 16, paddingBottom: 8, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  knapp: { alignItems: "center", justifyContent: "center" },
  knappTekst: { fontSize: 19, fontWeight: "700" },
  sekundar: { borderWidth: 1, alignItems: "center", justifyContent: "center" },
});
