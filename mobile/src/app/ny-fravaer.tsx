// Meld fravær: ferie, sykdom, egenmelding, avspasering eller permisjon, fra–til dato. Driftsleder får
// varsel og godkjenner på web eller i appen. Lagres på telefonen og sendes når det er dekning.
import type { Schemas } from "@spjelkdrift/api";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FRAVAER, forFravaer } from "../lib/kjerne";
import { synkNa } from "../lib/synk";
import { useTheme } from "../lib/theme";

type Type = Schemas["AbsenceKind"];

/** «3.11.2026» eller «3.11» (i år) til YYYY-MM-DD. */
function lesDato(t: string): string | null {
  const m = t.trim().match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?$/);
  if (!m) return null;
  const d = new Date(Number(m[3] ?? new Date().getFullYear()), Number(m[2]) - 1, Number(m[1]));
  if (d.getDate() !== Number(m[1])) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const idag = () => {
  const d = new Date();
  return `${d.getDate()}.${d.getMonth() + 1}`;
};

export default function NyttFravaer() {
  const { c, radius, size } = useTheme();
  const [type, setType] = useState<Type>("sykdom");
  const [fra, setFra] = useState(idag());
  const [til, setTil] = useState(idag());
  const [timer, setTimer] = useState("");
  const [notat, setNotat] = useState("");
  const [sender, setSender] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);

  async function lagre() {
    const from = lesDato(fra);
    const to = lesDato(til);
    if (!from || !to) return setFeil("Skriv datoene som 3.11 eller 3.11.2026");
    if (to < from) return setFeil("Til-dato må være samme dag eller senere");
    const t = timer.trim() ? Number(timer.trim().replace(",", ".")) : null;
    if (t !== null && !(t > 0 && t <= 24)) return setFeil("Timer per dag må være mellom 0 og 24");
    setSender(true);
    setFeil(null);
    await forFravaer({ kind: type, from, to, hours_per_day: t, note: notat.trim() || null });
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    void synkNa();
    router.back();
  }

  const felt = [styles.felt, { color: c.text, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget }];
  const valg = (valgt: boolean) => [
    styles.valg,
    { borderRadius: radius.control, minHeight: size.touchTarget, borderColor: valgt ? c.action : c.line, backgroundColor: valgt ? c.accentBg : c.surface },
  ];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
          <Text style={{ color: c.link, fontSize: 17 }}>Avbryt</Text>
        </Pressable>
        <Text style={[styles.tittel, { color: c.text }]}>Meld fravær</Text>

        <Text style={[styles.overskrift, { color: c.muted }]}>Type</Text>
        <View style={styles.valgRad}>
          {(Object.entries(FRAVAER) as [Type, string][]).map(([v, tekst]) => (
            <Pressable key={v} accessibilityRole="radio" accessibilityState={{ selected: type === v }} onPress={() => setType(v)} style={valg(type === v)}>
              <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{tekst}</Text>
            </Pressable>
          ))}
        </View>

        <Text style={[styles.overskrift, { color: c.muted }]}>Periode</Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <TextInput value={fra} onChangeText={setFra} placeholder="Fra, f.eks. 3.11" placeholderTextColor={c.muted} keyboardType="numbers-and-punctuation" style={[felt, { flex: 1 }]} />
          <TextInput value={til} onChangeText={setTil} placeholder="Til, f.eks. 7.11" placeholderTextColor={c.muted} keyboardType="numbers-and-punctuation" style={[felt, { flex: 1 }]} />
        </View>
        <TextInput
          value={timer}
          onChangeText={setTimer}
          placeholder="Timer per dag (tom = hele dager)"
          placeholderTextColor={c.muted}
          keyboardType="decimal-pad"
          style={felt}
        />

        <Text style={[styles.overskrift, { color: c.muted }]}>Merknad (valgfritt)</Text>
        <TextInput value={notat} onChangeText={setNotat} placeholder="F.eks. sykt barn" placeholderTextColor={c.muted} multiline style={[felt, { minHeight: 72 }]} />
        <Text style={{ color: c.muted, fontSize: 14 }}>Ikke skriv diagnose eller helseopplysninger.</Text>
      </ScrollView>

      <View style={[styles.bunn, { borderColor: c.line }]}>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        <Pressable
          accessibilityRole="button"
          onPress={lagre}
          disabled={sender}
          style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton + 4, opacity: sender ? 0.5 : 1 }]}
        >
          <Text style={[styles.knappTekst, { color: c.onAction }]}>{sender ? "Lagrer …" : "Send fravær"}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 10 },
  tittel: { fontSize: 26, fontWeight: "700" },
  overskrift: { fontSize: 12, fontWeight: "700", letterSpacing: 0.7, textTransform: "uppercase", marginTop: 8 },
  felt: { borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, fontSize: 17 },
  valgRad: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  valg: { borderWidth: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  merknad: { padding: 12, fontSize: 15 },
  bunn: { padding: 16, paddingBottom: 8, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  knapp: { flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" },
  knappTekst: { fontSize: 19, fontWeight: "700" },
});
