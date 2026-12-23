// Kall ut sjåfører fra telefonen: kort melding, eventuelt rode, og hvem. Alle som kan kjøre er valgt
// fra start, så det vanlige tilfellet («alle ut nå») er to trykk. Krever dekning, siden push skal ut nå.
import type { Schemas } from "@spjelkdrift/api";
import * as Crypto from "expo-crypto";
import * as Haptics from "expo-haptics";
import { Ikon } from "../components/Ikon";
import { Knapp } from "../components/Knapp";
import { Gruppe, GruppeTittel } from "../components/Liste";
import { Tilbake } from "../components/Tilbake";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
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

  /** Haken er til høyre når raden er valgt, som i lister på iPhone. */
  const valg = (id: string, navn: string, rolle: "radio" | "checkbox", paa: boolean, onPress: () => void) => (
    <Pressable
      key={id}
      accessibilityRole={rolle}
      accessibilityState={rolle === "radio" ? { selected: paa } : { checked: paa }}
      onPress={onPress}
      style={({ pressed }) => [styles.valg, { minHeight: size.primaryButton, backgroundColor: pressed ? c.raised : "transparent" }]}
    >
      <Text style={{ flex: 1, color: c.text, fontSize: 17 }}>{navn}</Text>
      {paa && <Ikon navn="hake" farge={c.link} str={22} />}
    </Pressable>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold} keyboardShouldPersistTaps="handled">
        <Tilbake />
        <Text style={[styles.tittel, { color: c.text }]}>Kall ut</Text>
        <TextInput value={melding} onChangeText={setMelding} multiline placeholder="Melding" placeholderTextColor={c.muted} accessibilityLabel="Melding" style={[styles.felt, { color: c.text, backgroundColor: c.surface, borderRadius: radius.card }]} />

        {ruter.length > 0 && (
          <View>
            <GruppeTittel>Rute (valgfritt)</GruppeTittel>
            <Gruppe>{ruter.map((r) => valg(r.id, r.name, "radio", rute === r.id, () => setRute(rute === r.id ? null : r.id)))}</Gruppe>
          </View>
        )}

        <View>
          <GruppeTittel>Hvem</GruppeTittel>
          {folk === null && !feil && <ActivityIndicator color={c.muted} />}
          {!!folk?.length && <Gruppe>{folk.map((p) => valg(p.id, p.name, "checkbox", valgt.has(p.id), () => bytt(p.id)))}</Gruppe>}
        </View>
      </ScrollView>

      <View style={[styles.bunn, { borderColor: c.line }]}>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        <Knapp tekst={sender ? "Sender …" : valgt.size === 1 ? "Kall ut 1 sjåfør" : `Kall ut ${valgt.size} sjåfører`} onPress={send} opptatt={sender} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 10 },
  tittel: { fontSize: 34, fontWeight: "700", letterSpacing: -0.8 },
  felt: { minHeight: 72, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14, fontSize: 17 },
  valg: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16 },
  merknad: { padding: 12, fontSize: 15 },
  bunn: { padding: 16, paddingBottom: 8, gap: 8 },
});
