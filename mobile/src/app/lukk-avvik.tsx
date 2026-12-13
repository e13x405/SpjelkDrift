// Rett et avvik: se hva som er meldt, skriv hva du gjorde, ta bilde av resultatet og lukk.
// Lagres på telefonen og sendes når det er dekning.
import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Bilder } from "../components/Bilder";
import { lukkAvvik } from "../lib/kjerne";
import { synkNa } from "../lib/synk";
import { useAvvik } from "../lib/useAvvik";
import { useTheme } from "../lib/theme";
import { frist } from "../lib/useOppgaver";

const ALVOR = { lav: "Lav", middels: "Middels", hoy: "Høy" } as const;

export default function LukkAvvik() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c, radius, size } = useTheme();
  const { avvik } = useAvvik();
  const a = avvik.find((x) => x.id === id);
  const [notat, setNotat] = useState("");
  const [bilder, setBilder] = useState<string[]>([]);
  const [sender, setSender] = useState(false);

  async function lukk() {
    if (!a) return;
    setSender(true);
    await lukkAvvik(a.id, notat, bilder);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    void synkNa();
    router.back();
  }

  const felt = [styles.felt, { color: c.text, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget }];
  const f = frist(a?.due_date);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
          <Text style={{ color: c.link, fontSize: 17 }}>Tilbake</Text>
        </Pressable>
        {!a ? (
          <Text style={{ color: c.muted, fontSize: 16 }}>Fant ikke avviket. Det kan være lukket allerede.</Text>
        ) : (
          <>
            <Text style={[styles.tittel, { color: c.text }]}>{a.title}</Text>
            <Text style={{ color: c.muted, fontSize: 15 }}>
              {[a.site_name, a.object_name, `Alvor: ${ALVOR[a.severity]}`, f?.tekst].filter(Boolean).join(" · ")}
            </Text>
            {!!a.description && <Text style={{ color: c.text, fontSize: 16 }}>{a.description}</Text>}
            {!!a.reported_by_name && (
              <Text style={{ color: c.muted, fontSize: 14 }}>
                Meldt av {a.reported_by_name} {new Date(a.reported_at).toLocaleDateString("nb-NO", { day: "numeric", month: "short" })}
              </Text>
            )}

            <Text style={[styles.overskrift, { color: c.muted }]}>Hva gjorde du</Text>
            <TextInput value={notat} onChangeText={setNotat} placeholder="F.eks. byttet lampe" placeholderTextColor={c.muted} multiline style={[felt, { minHeight: 80 }]} />
            <Text style={[styles.overskrift, { color: c.muted }]}>Bilde av resultatet</Text>
            <Bilder bilder={bilder} endre={setBilder} />
          </>
        )}
      </ScrollView>

      {a && (
        <View style={[styles.bunn, { borderColor: c.line }]}>
          <Pressable
            accessibilityRole="button"
            onPress={lukk}
            disabled={sender}
            style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton + 4, opacity: sender ? 0.5 : 1 }]}
          >
            <Text style={[styles.knappTekst, { color: c.onAction }]}>{sender ? "Lagrer …" : "Rettet, lukk avviket"}</Text>
          </Pressable>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 10 },
  tittel: { fontSize: 26, fontWeight: "700" },
  overskrift: { fontSize: 12, fontWeight: "700", letterSpacing: 0.7, textTransform: "uppercase", marginTop: 8 },
  felt: { borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, fontSize: 17 },
  bunn: { padding: 16, paddingBottom: 8, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  knapp: { flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" },
  knappTekst: { fontSize: 19, fontWeight: "700" },
});
