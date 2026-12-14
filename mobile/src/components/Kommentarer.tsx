// Kommentarer på en oppgave: korte beskjeder mellom driftsleder og den som gjør jobben. Krever dekning;
// uten dekning vises ingenting, så oppgaven fortsatt kan gjøres offline.
import type { Schemas } from "@spjelkdrift/api";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { hent } from "../lib/sesongdrift";
import { api } from "../lib/session";
import { useTheme } from "../lib/theme";

type Kommentar = Schemas["TaskComment"];

function naar(iso: string): string {
  return new Date(iso).toLocaleString("nb-NO", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function Kommentarer({ oppgaveId, kanSkrive }: { oppgaveId: string; kanSkrive: boolean }) {
  const { c, radius, size } = useTheme();
  const [liste, setListe] = useState<Kommentar[] | null>(null);
  const [tekst, setTekst] = useState("");
  const [sender, setSender] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);

  useEffect(() => {
    let aktiv = true;
    hent(({ signal, header }) => api.GET("/api/oppgaver/{id}/kommentarer", { params: { header, path: { id: oppgaveId } }, signal }))
      .then((l) => aktiv && setListe(l))
      .catch(() => aktiv && setListe(null));
    return () => {
      aktiv = false;
    };
  }, [oppgaveId]);

  async function send() {
    if (!tekst.trim()) return;
    setSender(true);
    setFeil(null);
    try {
      const ny = await hent(({ signal, header }) =>
        api.POST("/api/oppgaver/{id}/kommentarer", { params: { header, path: { id: oppgaveId } }, body: { body: tekst }, signal }),
      );
      setListe((l) => [...(l ?? []), ny]);
      setTekst("");
    } catch {
      setFeil("Kommentaren ble ikke sendt. Prøv igjen når du har dekning.");
    } finally {
      setSender(false);
    }
  }

  if (liste === null) return null;
  return (
    <View style={{ gap: 8, marginTop: 16 }}>
      <Text style={[styles.overskrift, { color: c.muted }]}>Kommentarer</Text>
      {liste.map((k) => (
        <View key={k.id} style={[styles.kort, { borderColor: c.line, backgroundColor: k.mine ? c.accentBg : c.surface, borderRadius: radius.control }]}>
          <Text style={{ color: c.muted, fontSize: 13 }}>
            {[k.mine ? "Deg" : k.author_name, naar(k.created_at)].filter(Boolean).join(" · ")}
          </Text>
          <Text style={{ color: c.text, fontSize: 16 }}>{k.body}</Text>
        </View>
      ))}
      {kanSkrive && (
        <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-end" }}>
          <TextInput
            value={tekst}
            onChangeText={setTekst}
            placeholder="Skriv en kommentar"
            placeholderTextColor={c.muted}
            multiline
            style={[styles.felt, { flex: 1, color: c.text, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget }]}
          />
          <Pressable
            accessibilityRole="button"
            onPress={send}
            disabled={sender || !tekst.trim()}
            style={[styles.send, { borderColor: c.line, borderRadius: radius.control, minHeight: size.touchTarget, opacity: sender || !tekst.trim() ? 0.5 : 1 }]}
          >
            <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{sender ? "…" : "Send"}</Text>
          </Pressable>
        </View>
      )}
      {feil && <Text style={{ color: c.crit, fontSize: 14 }}>{feil}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  overskrift: { fontSize: 12, fontWeight: "700", letterSpacing: 0.7, textTransform: "uppercase" },
  kort: { borderWidth: 1, padding: 12, gap: 2 },
  felt: { borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, fontSize: 16 },
  send: { borderWidth: 1, paddingHorizontal: 16, justifyContent: "center" },
});
