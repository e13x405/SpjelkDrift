// Innlogging. E-posten fra sist står ferdig utfylt, og iOS kan fylle inn passordet fra nøkkelringen.
// Etter første innlogging tilbys lås med Face ID, så passordet sjelden trengs igjen.
import { useRef, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View, type TextInputInstance } from "react-native";
import { Logo } from "../components/Logo";
import { api, useSession } from "../lib/session";
import { useTheme } from "../lib/theme";

export default function Login() {
  const { signIn, sisteEpost } = useSession();
  const { c, radius, size } = useTheme();
  const [email, setEmail] = useState(sisteEpost);
  const passordFelt = useRef<TextInputInstance>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<string | null>(null);

  const input = [styles.input, { borderColor: c.line, backgroundColor: c.surface, color: c.text, borderRadius: radius.control, minHeight: size.touchTarget }];

  // Lenken kommer på e-post og åpnes i nettleseren, der det nye passordet settes.
  async function glemt() {
    setError(null);
    setInfo(null);
    if (!email.trim()) return setError("Skriv e-posten din først, så sender vi en lenke.");
    setBusy(true);
    try {
      const { data, response } = await api.POST("/api/auth/glemt-passord", { body: { email: email.trim() } });
      if (response.status === 429) setError("For mange forsøk. Vent litt og prøv igjen.");
      else if (data && !data.email_enabled) setError("E-post er ikke satt opp. Be driftsleder om en lenke for nytt passord.");
      else if (data) setInfo("Har du konto, får du en e-post med lenke for nytt passord om litt. Lenken virker i én time.");
      else setError("Kunne ikke sende. Prøv igjen.");
    } catch {
      setError("Ingen kontakt med serveren");
    }
    setBusy(false);
  }

  async function submit() {
    if (busy) return;
    if (!email.trim() || !password) return setError("Skriv e-post og passord.");
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      setError(await signIn(email.trim(), password));
    } catch {
      setError("Ingen kontakt med serveren. Sjekk dekningen og prøv igjen.");
    }
    setBusy(false);
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={[styles.screen, { backgroundColor: c.bg }]}>
      <View style={styles.form}>
        <View style={styles.topp}>
          <Logo hoyde={44} />
        </View>
        <Text style={[styles.tittel, { color: c.text }]}>Logg inn</Text>
        <View style={styles.felt}>
          <Text style={[styles.etikett, { color: c.muted }]}>E-post</Text>
          <TextInput
            style={input}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            autoComplete="email"
            textContentType="username"
            returnKeyType="next"
            onSubmitEditing={() => passordFelt.current?.focus()}
            submitBehavior="submit"
            value={email}
            onChangeText={setEmail}
            accessibilityLabel="E-post"
          />
        </View>
        <View style={styles.felt}>
          <Text style={[styles.etikett, { color: c.muted }]}>Passord</Text>
          <TextInput
            ref={passordFelt}
            style={input}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            returnKeyType="go"
            onSubmitEditing={submit}
            value={password}
            onChangeText={setPassword}
            accessibilityLabel="Passord"
          />
        </View>
        {error && <Text style={[styles.melding, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{error}</Text>}
        {info && <Text style={[styles.melding, { color: c.text, backgroundColor: c.surface, borderRadius: radius.control }]}>{info}</Text>}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ busy }}
          onPress={submit}
          disabled={busy}
          style={({ pressed }) => [
            styles.button,
            { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton, opacity: pressed ? 0.85 : 1 },
          ]}
        >
          {busy && <ActivityIndicator color={c.onAction} />}
          <Text style={[styles.buttonText, { color: c.onAction }]}>{busy ? "Logger inn" : "Logg inn"}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={glemt} disabled={busy} style={{ minHeight: size.touchTarget, justifyContent: "center", alignItems: "center" }}>
          <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>Glemt passord?</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: "center", padding: 24 },
  form: { gap: 16, width: "100%", maxWidth: 440, alignSelf: "center" },
  topp: { marginBottom: 24 },
  tittel: { fontSize: 26, fontWeight: "700" },
  felt: { gap: 6 },
  etikett: { fontSize: 14, fontWeight: "600" },
  input: { borderWidth: 1, paddingHorizontal: 16, fontSize: 17 },
  melding: { padding: 12, fontSize: 15, overflow: "hidden" },
  button: { flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center", marginTop: 4 },
  buttonText: { fontSize: 17, fontWeight: "600" },
});
