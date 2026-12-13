// Bytt passord fra telefonen. Krever dekning: passordet sjekkes på serveren. Andre innlogginger
// (web, andre telefoner) logges ut, denne beholdes.
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "../lib/session";
import { useTheme } from "../lib/theme";

const MIN = 10;

export default function Konto() {
  const { c, radius, size } = useTheme();
  const [naa, setNaa] = useState("");
  const [nytt, setNytt] = useState("");
  const [igjen, setIgjen] = useState("");
  const [sender, setSender] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);
  const [ferdig, setFerdig] = useState(false);

  async function lagre() {
    if (!naa) return setFeil("Skriv passordet du har nå");
    if (nytt.length < MIN) return setFeil(`Det nye passordet må ha minst ${MIN} tegn`);
    if (nytt !== igjen) return setFeil("De to nye passordene er ikke like");
    setSender(true);
    setFeil(null);
    try {
      const { response, error } = await api.PUT("/api/me/passord", { body: { current: naa, new: nytt } });
      if (!response.ok) {
        setFeil(error?.message ?? `Feil fra serveren (${response.status})`);
        return;
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setFerdig(true);
      setNaa("");
      setNytt("");
      setIgjen("");
    } catch {
      setFeil("Ingen kontakt med serveren. Prøv igjen når du har dekning.");
    } finally {
      setSender(false);
    }
  }

  const felt = [
    styles.felt,
    { color: c.text, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget },
  ];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
          <Text style={{ color: c.link, fontSize: 17 }}>Tilbake</Text>
        </Pressable>
        <Text style={[styles.tittel, { color: c.text }]}>Bytt passord</Text>
        <Text style={{ color: c.muted, fontSize: 15 }}>
          Du blir logget ut andre steder, for eksempel på web og andre telefoner. Her er du fortsatt logget inn.
        </Text>
        <TextInput
          value={naa}
          onChangeText={setNaa}
          placeholder="Passordet du har nå"
          placeholderTextColor={c.muted}
          secureTextEntry
          autoComplete="current-password"
          textContentType="password"
          style={[felt, { marginTop: 12 }]}
        />
        <TextInput
          value={nytt}
          onChangeText={setNytt}
          placeholder={`Nytt passord (minst ${MIN} tegn)`}
          placeholderTextColor={c.muted}
          secureTextEntry
          autoComplete="new-password"
          textContentType="newPassword"
          style={felt}
        />
        <TextInput
          value={igjen}
          onChangeText={setIgjen}
          placeholder="Nytt passord en gang til"
          placeholderTextColor={c.muted}
          secureTextEntry
          autoComplete="new-password"
          textContentType="newPassword"
          onSubmitEditing={lagre}
          style={felt}
        />
        {ferdig && (
          <Text style={[styles.merknad, { color: c.text, backgroundColor: c.accentBg, borderRadius: radius.control }]}>
            Passordet er byttet.
          </Text>
        )}
      </ScrollView>

      <View style={[styles.bunn, { borderColor: c.line }]}>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        <Pressable
          accessibilityRole="button"
          onPress={lagre}
          disabled={sender}
          style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton + 4, opacity: sender ? 0.5 : 1 }]}
        >
          <Text style={[styles.knappTekst, { color: c.onAction }]}>{sender ? "Lagrer …" : "Bytt passord"}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 10 },
  tittel: { fontSize: 26, fontWeight: "700" },
  felt: { borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, fontSize: 17 },
  merknad: { padding: 12, fontSize: 15 },
  bunn: { padding: 16, paddingBottom: 8, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  knapp: { flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" },
  knappTekst: { fontSize: 19, fontWeight: "700" },
});
