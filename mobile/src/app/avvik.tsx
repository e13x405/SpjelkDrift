// Meld avvik: kort tekst, hvor alvorlig, bilde og send. Posisjonen tas med hvis den er tilgjengelig.
// Lagres på telefonen og sendes når det er dekning.
import * as Haptics from "expo-haptics";
import * as Location from "expo-location";
import { Knapp } from "../components/Knapp";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Bilder } from "../components/Bilder";
import { MeldValg } from "../components/MeldValg";
import { meldAvvik, type Alvorlighet } from "../lib/kjerne";
import { meldLagret } from "../lib/melding";
import { useTur } from "../lib/tur";
import { NettBanner } from "../components/NettBanner";
import { synkNa } from "../lib/synk";
import { useTheme } from "../lib/theme";
import { useOppgaver } from "../lib/useOppgaver";

const NIVAER: { verdi: Alvorlighet; tekst: string }[] = [
  { verdi: "lav", tekst: "Lav" },
  { verdi: "middels", tekst: "Middels" },
  { verdi: "hoy", tekst: "Høy" },
];

export default function MeldAvvik() {
  // Fra en oppgave, eller fra et skannet objekt (sted, objekt og navnet som vises).
  const { oppgave: oppgaveId, sted, objekt, navn, meld, hms, ved } = useLocalSearchParams<{
    oppgave?: string;
    sted?: string;
    objekt?: string;
    navn?: string;
    meld?: string;
    hms?: string;
    ved?: string;
  }>();
  const { c, radius, size } = useTheme();
  const { tilkoblet } = useTur();
  const { oppgaver } = useOppgaver();
  const oppgave = oppgaver.find((o) => o.id === oppgaveId);
  const [tittel, setTittel] = useState("");
  const [beskrivelse, setBeskrivelse] = useState("");
  const [niva, setNiva] = useState<Alvorlighet>("middels");
  const [bilder, setBilder] = useState<string[]>([]);
  const [sender, setSender] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);

  async function send() {
    if (!tittel.trim()) {
      setFeil("Skriv kort hva som er feil");
      return;
    }
    setSender(true);
    // Bare posisjon vi allerede har tillatelse til. Spør ikke på nytt midt i et avvik.
    let pos: { lat: number; lon: number } | null = null;
    try {
      if ((await Location.getForegroundPermissionsAsync()).granted) {
        const p = (await Location.getLastKnownPositionAsync({ maxAge: 120_000 })) ?? null;
        if (p) pos = { lat: p.coords.latitude, lon: p.coords.longitude };
      }
    } catch {
      // Uten posisjon er også greit.
    }
    await meldAvvik(
      {
        title: tittel.trim(),
        description: beskrivelse.trim() || null,
        severity: niva,
        task_id: oppgave?.id ?? null,
        site_id: oppgave?.site_id ?? sted ?? null,
        object_id: oppgave?.object_id ?? objekt ?? null,
        lat: pos?.lat ?? null,
        lon: pos?.lon ?? null,
      },
      bilder,
    );
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    void synkNa();
    meldLagret("Avvik meldt", tilkoblet);
    router.back();
  }

  const felt = [styles.felt, { color: c.text, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget }];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
          <Text style={{ color: c.link, fontSize: 17 }}>Avbryt</Text>
        </Pressable>
        <NettBanner />
        <Text style={[styles.tittel, { color: c.text }]}>{meld ? "Meld" : "Meld avvik"}</Text>
        {meld && (hms === "1" || ved === "1") && <MeldValg valgt="avvik" hms={hms === "1"} ved={ved === "1"} />}
        {oppgave && <Text style={{ color: c.muted, fontSize: 15 }}>{[oppgave.title, oppgave.site_name].filter(Boolean).join(" · ")}</Text>}
        {!oppgave && navn && <Text style={{ color: c.muted, fontSize: 15 }}>{navn}</Text>}

        <TextInput value={tittel} onChangeText={setTittel} placeholder="Hva er feil?" placeholderTextColor={c.muted} autoFocus style={[felt, { marginTop: 12 }]} />
        <TextInput
          value={beskrivelse}
          onChangeText={setBeskrivelse}
          placeholder="Mer om det (valgfritt)"
          placeholderTextColor={c.muted}
          multiline
          style={[felt, { minHeight: 88 }]}
        />

        <Text style={[styles.overskrift, { color: c.muted }]}>Bilder</Text>
        <Bilder bilder={bilder} endre={setBilder} />

        <Text style={[styles.overskrift, { color: c.muted }]}>Hvor alvorlig</Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {NIVAER.map((n) => (
            <Pressable
              key={n.verdi}
              accessibilityRole="radio"
              accessibilityState={{ selected: niva === n.verdi }}
              onPress={() => setNiva(n.verdi)}
              style={[styles.valg, { borderRadius: radius.control, minHeight: size.touchTarget, borderColor: niva === n.verdi ? c.action : c.line, backgroundColor: niva === n.verdi ? c.accentBg : c.surface }]}
            >
              <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{n.tekst}</Text>
            </Pressable>
          ))}
        </View>

        {!oppgave && !sted && !objekt && (
          <Pressable accessibilityRole="button" onPress={() => router.replace("/skann")} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
            <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>Gjelder det noe med QR-etikett? Skann den</Text>
          </Pressable>
        )}
      </ScrollView>

      <View style={[styles.bunn, { borderColor: c.line }]}>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        <Knapp tekst={sender ? "Lagrer …" : "Send avvik"} ikon="avvik" onPress={send} opptatt={sender} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 10 },
  tittel: { fontSize: 34, fontWeight: "700", letterSpacing: -0.8 },
  overskrift: { fontSize: 14, fontWeight: "500", marginTop: 8 },
  felt: { borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, fontSize: 17 },
  valg: { flex: 1, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  merknad: { padding: 12, fontSize: 15 },
  bunn: { padding: 16, paddingBottom: 8, gap: 8 },
});
