// Kontoer laget med midlertidig passord må velge sitt eget før appen vises. Krever dekning.
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { api, useSession } from "../lib/session";
import { useTheme } from "../lib/theme";
import { Knapp } from "./Knapp";
import { Logo } from "./Logo";
import { PassordFelt } from "./PassordFelt";

const MIN = 8;

export function ForsteGangPassord() {
  const { c, radius, size } = useTheme();
  const { midlertidigPassord, passordByttet, signOut } = useSession();
  const [naa, setNaa] = useState("");
  const [nytt, setNytt] = useState("");
  const [sender, setSender] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);
  const gammelt = midlertidigPassord ?? naa;

  async function lagre() {
    if (!gammelt) return setFeil("Skriv det midlertidige passordet");
    if (nytt.length < MIN) return setFeil(`Passordet må ha minst ${MIN} tegn`);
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
          <Text style={{ color: c.muted, fontSize: 16 }}>Passordet du fikk av lederen din, var midlertidig.</Text>
          {!midlertidigPassord && (
            <View style={styles.felt}>
              <Text style={[styles.etikett, { color: c.muted }]}>Det midlertidige passordet</Text>
              <PassordFelt navn="Det midlertidige passordet" verdi={naa} onVerdi={setNaa} />
            </View>
          )}
          <View style={styles.felt}>
            <Text style={[styles.etikett, { color: c.muted }]}>Nytt passord (minst {MIN} tegn)</Text>
            <PassordFelt nytt navn="Nytt passord" verdi={nytt} onVerdi={setNytt} onFerdig={lagre} autoFocus={!!midlertidigPassord} />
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
  tittel: { fontSize: 28, fontWeight: "700", letterSpacing: -0.6 },
  felt: { gap: 6 },
  etikett: { fontSize: 14, fontWeight: "600" },
  melding: { padding: 12, fontSize: 15, overflow: "hidden" },
});
