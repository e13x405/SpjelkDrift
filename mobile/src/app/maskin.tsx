// Én maskin: les av telleren med ett trykk, eller før at service er gjort. Lagres på telefonen og
// sendes når det er dekning.
import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { forService, lesAvTeller } from "../lib/kjerne";
import { maskinMerker } from "../lib/maskin";
import { synkNa } from "../lib/synk";
import { useMaskiner } from "../lib/useMaskiner";
import { useTheme } from "../lib/theme";

export default function MaskinSkjerm() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c, radius, size } = useTheme();
  const { maskiner } = useMaskiner();
  const m = maskiner.find((x) => x.id === id);
  const [verdi, setVerdi] = useState("");
  const [service, setService] = useState(false);
  const [notat, setNotat] = useState("");
  const [feil, setFeil] = useState<string | null>(null);
  const [sender, setSender] = useState(false);
  const enhet = m?.meter_unit === "km" ? "km" : "timer";

  async function lagre() {
    if (!m) return;
    setFeil(null);
    if (service) {
      setSender(true);
      await forService(m.id, notat);
    } else {
      const tall = Number(verdi.replace(",", ".").replace(/\s/g, ""));
      if (!verdi.trim() || !Number.isFinite(tall) || tall < 0) return setFeil(`Skriv hvor mange ${enhet} telleren viser`);
      if (m.meter_value != null && tall < m.meter_value)
        return setFeil(`Telleren står allerede på ${m.meter_value}. Sjekk tallet.`);
      setSender(true);
      await lesAvTeller(m.id, tall);
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    void synkNa();
    router.back();
  }

  const felt = [styles.felt, { color: c.text, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget }];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
          <Text style={{ color: c.link, fontSize: 17 }}>Tilbake</Text>
        </Pressable>
        {!m ? (
          <Text style={{ color: c.muted, fontSize: 16 }}>Fant ikke maskinen.</Text>
        ) : (
          <>
            <Text style={[styles.tittel, { color: c.text }]}>{m.name}</Text>
            <Text style={{ color: c.muted, fontSize: 15 }}>{[m.category, m.reg_number, m.model_year].filter(Boolean).join(" · ")}</Text>
            {maskinMerker(m).map((mk) => (
              <Text key={mk.tekst} style={[styles.merknad, { color: mk.forfalt ? c.crit : c.text, backgroundColor: mk.forfalt ? c.critBg : c.warnBg, borderRadius: radius.control }]}>
                {mk.tekst}
              </Text>
            ))}
            {!!m.notes && <Text style={{ color: c.text, fontSize: 16 }}>{m.notes}</Text>}

            {service ? (
              <>
                <Text style={[styles.overskrift, { color: c.muted }]}>Service utført i dag</Text>
                <TextInput value={notat} onChangeText={setNotat} placeholder="Hva ble gjort, f.eks. olje og filter" placeholderTextColor={c.muted} multiline style={[felt, { minHeight: 80 }]} autoFocus />
                <Pressable accessibilityRole="button" onPress={() => setService(false)} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
                  <Text style={{ color: c.link, fontSize: 16 }}>Les av telleren i stedet</Text>
                </Pressable>
              </>
            ) : m.meter_unit ? (
              <>
                <Text style={[styles.overskrift, { color: c.muted }]}>Telleren nå ({enhet})</Text>
                <TextInput
                  value={verdi}
                  onChangeText={setVerdi}
                  placeholder={m.meter_value != null ? `Sist ${m.meter_value}` : "F.eks. 4410"}
                  placeholderTextColor={c.muted}
                  keyboardType="decimal-pad"
                  style={[felt, { fontSize: 28, fontWeight: "700", minHeight: 64 }]}
                  autoFocus
                />
                <Pressable accessibilityRole="button" onPress={() => setService(true)} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
                  <Text style={{ color: c.link, fontSize: 16 }}>Før service i stedet</Text>
                </Pressable>
              </>
            ) : (
              <Pressable accessibilityRole="button" onPress={() => setService(true)} style={[felt, { justifyContent: "center", alignItems: "center" }]}>
                <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>Før service</Text>
              </Pressable>
            )}
          </>
        )}
      </ScrollView>

      {m && (m.meter_unit || service) && (
        <View style={[styles.bunn, { borderColor: c.line }]}>
          {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
          <Pressable
            accessibilityRole="button"
            onPress={lagre}
            disabled={sender}
            style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton + 4, opacity: sender ? 0.5 : 1 }]}
          >
            <Text style={[styles.knappTekst, { color: c.onAction }]}>{sender ? "Lagrer …" : service ? "Lagre service" : "Lagre"}</Text>
          </Pressable>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 10 },
  tittel: { fontSize: 26, fontWeight: "700" },
  overskrift: { fontSize: 12, fontWeight: "700", letterSpacing: 0.7, textTransform: "uppercase", marginTop: 8 },
  felt: { borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, fontSize: 17 },
  merknad: { padding: 12, fontSize: 15, fontWeight: "600" },
  bunn: { padding: 16, paddingBottom: 8, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  knapp: { flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" },
  knappTekst: { fontSize: 19, fontWeight: "700" },
});
