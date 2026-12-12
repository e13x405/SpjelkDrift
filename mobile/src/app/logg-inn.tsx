import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSession } from "../lib/session";
import { useTheme } from "../lib/theme";

export default function Login() {
  const { signIn } = useSession();
  const { c, radius, size } = useTheme();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const input = [styles.input, { borderColor: c.line, backgroundColor: c.surface, color: c.text, borderRadius: radius.control, minHeight: size.touchTarget }];

  async function submit() {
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
