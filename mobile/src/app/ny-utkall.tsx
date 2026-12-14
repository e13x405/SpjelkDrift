// Kall ut sjåfører fra telefonen: kort melding, eventuelt rode, og hvem. Alle som kan kjøre er valgt
// fra start, så det vanlige tilfellet («alle ut nå») er to trykk. Krever dekning, siden push skal ut nå.
import type { Schemas } from "@spjelkdrift/api";
import * as Crypto from "expo-crypto";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { hent, sesongdrift, type Rute } from "../lib/sesongdrift";
import { api } from "../lib/session";
import { useTheme } from "../lib/theme";

type Person = Schemas["Member"];
const KJORER = ["administrator", "driftsleder", "feltarbeider", "leverandor"];

export default function NyttUtkall() {
  const { c, radius, size } = useTheme();
  const [melding, setMelding] = useState("Ut og brøyt nå.");
  const [ruter, setRuter] = useState<Rute[]>([]);
  const [rute, setRute] = useState<string | null>(null);
  const [folk, setFolk] = useState<Person[] | null>(null);
  const [valgt, setValgt] = useState<Set<string>>(new Set());
  const [sender, setSender] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);

  useEffect(() => {
    sesongdrift.ruter().then(setRuter).catch(() => {});
    hent(({ signal, header }) => api.GET("/api/org/medlemmer", { params: { header }, signal }))
      .then((m) => {
        const kan = m.filter((p) => !p.disabled && KJORER.includes(p.role)).sort((a, b) => a.name.localeCompare(b.name, "nb"));
        setFolk(kan);
        setValgt(new Set(kan.filter((p) => p.role !== "administrator" && p.role !== "driftsleder").map((p) => p.id)));
      })
      .catch((e: Error) => setFeil(e.message));
  }, []);

  function bytt(id: string) {
    setValgt((v) => {
      const ny = new Set(v);
      if (ny.has(id)) ny.delete(id);
      else ny.add(id);
      return ny;
    });
  }

  async function send() {
    if (!melding.trim()) return setFeil("Skriv en kort melding");
    if (valgt.size === 0) return setFeil("Velg hvem som skal ut");
    setSender(true);
    setFeil(null);
    try {
      const u = await hent(({ signal, header }) =>
        api.POST("/api/utkall", {
          params: { header },
          body: { id: Crypto.randomUUID(), message: melding.trim(), user_ids: [...valgt], route_id: rute },
          signal,
        }),
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.replace({ pathname: "/utkall/[id]", params: { id: u.id } });
    } catch (e) {
      setFeil((e as Error).message);
      setSender(false);
    }
  }

  const felt = [styles.felt, { color: c.text, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget }];
  const knapp = (på: boolean) => [
    styles.valg,
    { borderRadius: radius.control, minHeight: size.touchTarget, borderColor: på ? c.action : c.line, backgroundColor: på ? c.accentBg : c.surface },
  ];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
          <Text style={{ color: c.link, fontSize: 17 }}>Avbryt</Text>
        </Pressable>
        <Text style={[styles.tittel, { color: c.text }]}>Kall ut</Text>
        <TextInput value={melding} onChangeText={setMelding} multiline placeholder="Melding" placeholderTextColor={c.muted} style={[felt, { minHeight: 72 }]} />

        {ruter.length > 0 && (
          <>
            <Text style={[styles.overskrift, { color: c.muted }]}>Rode (valgfritt)</Text>
            <View style={styles.rutenett}>
              {ruter.map((r) => (
                <Pressable key={r.id} accessibilityRole="radio" accessibilityState={{ selected: rute === r.id }} onPress={() => setRute(rute === r.id ? null : r.id)} style={[knapp(rute === r.id), { flexBasis: "47%" }]}>
                  <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }} numberOfLines={1}>
                    {r.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          </>
        )}

        <Text style={[styles.overskrift, { color: c.muted }]}>Hvem</Text>
        {folk === null && !feil && <Text style={{ color: c.muted }}>Henter …</Text>}
        {folk?.map((p) => (
          <Pressable key={p.id} accessibilityRole="checkbox" accessibilityState={{ checked: valgt.has(p.id) }} onPress={() => bytt(p.id)} style={[knapp(valgt.has(p.id)), styles.person]}>
            <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>{p.name}</Text>
            <Text style={{ color: valgt.has(p.id) ? c.text : c.muted, fontSize: 15 }}>{valgt.has(p.id) ? "Kalles ut" : "Ikke med"}</Text>
          </Pressable>
        ))}
      </ScrollView>

      <View style={[styles.bunn, { borderColor: c.line }]}>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        <Pressable
          accessibilityRole="button"
          onPress={send}
          disabled={sender}
          style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton + 4, opacity: sender ? 0.5 : 1 }]}
        >
          <Text style={[styles.knappTekst, { color: c.onAction }]}>{sender ? "Sender …" : `Kall ut ${valgt.size}`}</Text>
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
  valg: { borderWidth: 1, alignItems: "center", justifyContent: "center" },
  person: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 14 },
  rutenett: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  merknad: { padding: 12, fontSize: 15 },
  bunn: { padding: 16, paddingBottom: 8, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  knapp: { alignItems: "center", justifyContent: "center" },
  knappTekst: { fontSize: 19, fontWeight: "700" },
});
