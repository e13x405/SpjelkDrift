// Kontoer laget med midlertidig passord må velge sitt eget før appen vises. Krever dekning.
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { api, useSession } from "../lib/session";
import { useTheme } from "../lib/theme";
import { Knapp } from "./Knapp";
import { Logo } from "./Logo";

const MIN = 8;

export function ForsteGangPassord() {
  const { c, radius, size } = useTheme();
  const { midlertidigPassord, passordByttet, signOut } = useSession();
  const [naa, setNaa] = useState("");
  const [nytt, setNytt] = useState("");
  const [igjen, setIgjen] = useState("");
  const [sender, setSender] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);
  const input = [styles.input, { borderColor: c.line, backgroundColor: c.surface, color: c.text, borderRadius: radius.control, minHeight: size.touchTarget }];
  const gammelt = midlertidigPassord ?? naa;

  async function lagre() {
    if (!gammelt) return setFeil("Skriv det midlertidige passordet");
    if (nytt.length < MIN) return setFeil(`Passordet må ha minst ${MIN} tegn`);
    if (nytt !== igjen) return setFeil("Passordene er ikke like");
    setSender(true);
    setFeil(null);
    try {
      const { response, error } = await api.PUT("/api/me/passord", { body: { current: gammelt, new: nytt } });
      if (!response.ok) return setFeil(error?.message ?? `Feil fra serveren (${response.status})`);
      passordByttet();
    } catch {
      setFeil("Ingen kontakt med serveren. Prøv igjen når du har dekning.");
    } finally {
      setSender(false);
    }
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
        <View style={styles.form}>
          <Logo hoyde={44} />
          <Text style={[styles.tittel, { color: c.text }]}>Velg ditt eget passord</Text>
          <Text style={{ color: c.muted, fontSize: 16 }}>Du logget inn med et midlertidig passord fra driftsleder.</Text>
          {!midlertidigPassord && (
            <View style={styles.felt}>
              <Text style={[styles.etikett, { color: c.muted }]}>Det midlertidige passordet</Text>
              <TextInput style={input} secureTextEntry autoComplete="current-password" value={naa} onChangeText={setNaa} accessibilityLabel="Det midlertidige passordet" />
            </View>
          )}
          <View style={styles.felt}>
            <Text style={[styles.etikett, { color: c.muted }]}>Nytt passord (minst {MIN} tegn)</Text>
            <TextInput style={input} secureTextEntry autoComplete="new-password" textContentType="newPassword" value={nytt} onChangeText={setNytt} accessibilityLabel="Nytt passord" />
          </View>
          <View style={styles.felt}>
            <Text style={[styles.etikett, { color: c.muted }]}>Nytt passord en gang til</Text>
            <TextInput
              style={input}
              secureTextEntry
              autoComplete="new-password"
              textContentType="newPassword"
              value={igjen}
              onChangeText={setIgjen}
              returnKeyType="go"
              onSubmitEditing={lagre}
              accessibilityLabel="Nytt passord en gang til"
            />
          </View>
          {feil && <Text style={[styles.melding, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
          <Knapp tekst={sender ? "Lagrer" : "Lagre passordet"} onPress={lagre} opptatt={sender} />
          <Pressable accessibilityRole="button" onPress={() => void signOut()} style={{ minHeight: size.touchTarget, justifyContent: "center", alignItems: "center" }}>
            <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>Logg ut</Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flexGrow: 1, justifyContent: "center", padding: 24 },
  form: { gap: 16, width: "100%", maxWidth: 440, alignSelf: "center" },
  tittel: { fontSize: 30, fontWeight: "700", letterSpacing: -0.5 },
  felt: { gap: 6 },
  etikett: { fontSize: 14, fontWeight: "600" },
  input: { borderWidth: 1, paddingHorizontal: 16, fontSize: 17 },
  melding: { padding: 12, fontSize: 15, overflow: "hidden" },
});
