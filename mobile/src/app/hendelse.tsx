// Meld uønsket hendelse (HMS): hva slags, kort hva som skjedde, hva du gjorde, bilde og send.
// Lagres på telefonen og sendes når det er dekning. Posisjonen tas med hvis den er tilgjengelig.
import * as Haptics from "expo-haptics";
import * as Location from "expo-location";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Bilder } from "../components/Bilder";
import { MeldValg } from "../components/MeldValg";
import { meldHendelse, type Hendelsestype } from "../lib/kjerne";
import { meldLagret } from "../lib/melding";
import { useTur } from "../lib/tur";
import { NettBanner } from "../components/NettBanner";
import { synkNa } from "../lib/synk";
import { useTheme } from "../lib/theme";

const TYPER: { verdi: Hendelsestype; tekst: string; hint: string }[] = [
  { verdi: "nestenulykke", tekst: "Nestenulykke", hint: "Kunne gått galt" },
  { verdi: "personskade", tekst: "Personskade", hint: "Noen ble skadet" },
  { verdi: "materiellskade", tekst: "Materiellskade", hint: "Maskin, bil, utstyr" },
  { verdi: "miljo", tekst: "Miljø", hint: "Utslipp, søl" },
  { verdi: "annet", tekst: "Annet", hint: "Noe annet uønsket" },
];

export default function MeldHendelse() {
  const { c, radius, size } = useTheme();
  const { tilkoblet } = useTur();
  const { meld, ved } = useLocalSearchParams<{ meld?: string; ved?: string }>();
  const [type, setType] = useState<Hendelsestype | null>(null);
  const [tittel, setTittel] = useState("");
  const [beskrivelse, setBeskrivelse] = useState("");
  const [tiltak, setTiltak] = useState("");
  const [fravaer, setFravaer] = useState(false);
  const [bilder, setBilder] = useState<string[]>([]);
  const [sender, setSender] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);

  async function send() {
    if (!type) return setFeil("Velg hva slags hendelse det er");
    if (!tittel.trim()) return setFeil("Skriv kort hva som skjedde");
    setSender(true);
    // Bare posisjon vi allerede har tillatelse til. Spør ikke på nytt midt i en melding.
    let pos: { lat: number; lon: number } | null = null;
    try {
      if ((await Location.getForegroundPermissionsAsync()).granted) {
        const p = (await Location.getLastKnownPositionAsync({ maxAge: 120_000 })) ?? null;
        if (p) pos = { lat: p.coords.latitude, lon: p.coords.longitude };
      }
    } catch {
      // Uten posisjon er også greit.
    }
    await meldHendelse(
      {
        kind: type,
        title: tittel.trim(),
        description: beskrivelse.trim() || null,
        immediate_action: tiltak.trim() || null,
        absence: type === "personskade" && fravaer,
        lat: pos?.lat ?? null,
        lon: pos?.lon ?? null,
      },
      bilder,
    );
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    void synkNa();
    meldLagret("Hendelse meldt", tilkoblet);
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
        <Text style={[styles.tittel, { color: c.text }]}>{meld ? "Meld" : "Meld uønsket hendelse"}</Text>
        {meld && <MeldValg valgt="hendelse" hms ved={ved === "1"} />}
        <Text style={{ color: c.muted, fontSize: 15 }}>Ledelsen får beskjed med en gang. Bare de og du ser meldingen.</Text>

        <Text style={[styles.overskrift, { color: c.muted }]}>Hva skjedde</Text>
        <View style={styles.rutenett}>
          {TYPER.map((t) => {
            const valgt = type === t.verdi;
            return (
              <Pressable
                key={t.verdi}
                accessibilityRole="radio"
                accessibilityState={{ selected: valgt }}
                onPress={() => setType(t.verdi)}
                style={[styles.valg, { borderRadius: radius.control, minHeight: size.touchTarget + 8, borderColor: valgt ? c.action : c.line, backgroundColor: valgt ? c.accentBg : c.surface }]}
              >
                <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{t.tekst}</Text>
                <Text style={{ color: c.muted, fontSize: 13 }}>{t.hint}</Text>
              </Pressable>
            );
          })}
        </View>

        <TextInput value={tittel} onChangeText={setTittel} placeholder="Kort hva som skjedde" placeholderTextColor={c.muted} style={[felt, { marginTop: 8 }]} />
        <TextInput value={beskrivelse} onChangeText={setBeskrivelse} placeholder="Mer om det (valgfritt)" placeholderTextColor={c.muted} multiline style={[felt, { minHeight: 80 }]} />
        <TextInput value={tiltak} onChangeText={setTiltak} placeholder="Hva gjorde du med en gang? (valgfritt)" placeholderTextColor={c.muted} multiline style={[felt, { minHeight: 64 }]} />

        {type === "personskade" && (
          <View style={[styles.bryter, { borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget }]}>
            <Text style={{ color: c.text, fontSize: 16, flex: 1 }}>Førte til fravær ut over i dag</Text>
            <Switch value={fravaer} onValueChange={setFravaer} accessibilityLabel="Førte til fravær" />
          </View>
        )}

        <Text style={[styles.overskrift, { color: c.muted }]}>Bilder</Text>
        <Bilder bilder={bilder} endre={setBilder} />
      </ScrollView>

      <View style={[styles.bunn, { borderColor: c.line }]}>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        <Pressable
          accessibilityRole="button"
          onPress={send}
          disabled={sender}
          style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton + 4, opacity: sender ? 0.5 : 1 }]}
        >
          <Text style={[styles.knappTekst, { color: c.onAction }]}>{sender ? "Lagrer …" : "Send"}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 10 },
  tittel: { fontSize: 24, fontWeight: "600", letterSpacing: -0.3 },
  overskrift: { fontSize: 14, fontWeight: "500", marginTop: 8 },
  felt: { borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, fontSize: 17 },
  rutenett: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  valg: { flexBasis: "47%", flexGrow: 1, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8, justifyContent: "center" },
  bryter: { flexDirection: "row", alignItems: "center", borderWidth: 1, paddingHorizontal: 14, gap: 12 },
  merknad: { padding: 12, fontSize: 15 },
  bunn: { padding: 16, paddingBottom: 8, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  knapp: { flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" },
  knappTekst: { fontSize: 19, fontWeight: "600" },
});
