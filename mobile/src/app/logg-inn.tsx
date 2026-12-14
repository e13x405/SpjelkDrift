import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { api, useSession } from "../lib/session";
import { useTheme } from "../lib/theme";

export default function Login() {
  const { signIn } = useSession();
  const { c, radius, size } = useTheme();
  const [email, setEmail] = useState("");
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
    setInfo(null);
    setBusy(true);
    setError(await signIn(email.trim(), password));
    setBusy(false);
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={[styles.screen, { backgroundColor: c.bg }]}>
      <View style={styles.form}>
        <Text style={[styles.title, { color: c.text }]}>SpjelkDrift</Text>
        <TextInput style={input} placeholder="E-post" placeholderTextColor={c.muted} autoCapitalize="none" keyboardType="email-address" autoComplete="email" value={email} onChangeText={setEmail} />
        <TextInput style={input} placeholder="Passord" placeholderTextColor={c.muted} secureTextEntry autoComplete="password" value={password} onChangeText={setPassword} />
        {error && <Text style={[styles.error, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{error}</Text>}
        <Pressable
          onPress={submit}
          disabled={busy}
          style={[styles.button, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton, opacity: busy ? 0.5 : 1 }]}
        >
          <Text style={[styles.buttonText, { color: c.onAction }]}>Logg inn</Text>
        </Pressable>
        {info && <Text style={[styles.error, { color: c.text, backgroundColor: c.surface, borderRadius: radius.control }]}>{info}</Text>}
        <Pressable accessibilityRole="button" onPress={glemt} disabled={busy} style={{ minHeight: size.touchTarget, justifyContent: "center", alignItems: "center" }}>
          <Text style={{ color: c.link, fontSize: 16 }}>Glemt passord?</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: "center", padding: 24 },
  form: { gap: 12 },
  title: { fontSize: 28, fontWeight: "600", marginBottom: 12 },
  input: { borderWidth: 1, paddingHorizontal: 16, fontSize: 17 },
  error: { padding: 12, fontSize: 15 },
  button: { alignItems: "center", justifyContent: "center" },
  buttonText: { fontSize: 17, fontWeight: "600" },
});
