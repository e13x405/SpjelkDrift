// En uønsket hendelse åpnet fra et varsel: hva som skjedde, hvor, tiltak og hvem som følger opp.
// Bare lesing. Oppfølging og lukking gjøres på web.
import type { Schemas } from "@spjelkdrift/api";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Tilbake } from "../../components/Tilbake";
import { hent } from "../../lib/sesongdrift";
import { api } from "../../lib/session";
import { useTheme } from "../../lib/theme";

type Hendelse = Schemas["Incident"];

const TYPE: Record<string, string> = {
  nestenulykke: "Nestenulykke",
  personskade: "Personskade",
  materiellskade: "Materiellskade",
  miljo: "Miljø",
  annet: "Annet",
};

const dato = (s: string) => new Date(s).toLocaleString("nb-NO", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function HendelseSkjerm() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c, radius } = useTheme();
  const [h, setH] = useState<Hendelse | null>(null);
  const [feil, setFeil] = useState<string | null>(null);

  useEffect(() => {
    hent(({ signal, header }) => api.GET("/api/hms/hendelser", { params: { header, query: {} }, signal }))
      .then((liste) => {
        const funnet = liste.find((x) => x.id === id);
        if (funnet) setH(funnet);
        else setFeil("Fant ikke hendelsen.");
      })
      .catch((e: Error) => setFeil(e.message));
  }, [id]);

  const linjer: [string, string | null | undefined][] = h
    ? [
        ["Hva skjedde", h.description],
        ["Sted", [h.site_name, h.location].filter(Boolean).join(" · ")],
        ["Det som ble gjort", h.immediate_action],
        ["Årsak", h.cause],
        ["Tiltak", h.measures],
        ["Følges opp av", h.responsible_name],
        ["Frist", h.due_date],
        ["Meldt av", h.reported_by_name],
      ]
    : [];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold}>
        <Tilbake />
        <Text style={[styles.tittel, { color: c.text }]}>{h?.title ?? "Hendelse"}</Text>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        {h && (
          <>
            <Text style={{ color: c.muted, fontSize: 15 }}>{[TYPE[h.kind] ?? h.kind, dato(h.occurred_at)].join(" · ")}</Text>
            {linjer
              .filter(([, v]) => v)
              .map(([navn, v]) => (
                <View key={navn} style={{ marginTop: 12 }}>
                  <Text style={{ color: c.muted, fontSize: 14, fontWeight: "500" }}>{navn}</Text>
                  <Text style={{ color: c.text, fontSize: 17 }}>{v}</Text>
                </View>
              ))}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 4 },
  tittel: { fontSize: 24, fontWeight: "600", letterSpacing: -0.3 },
  merknad: { padding: 12, fontSize: 15, marginTop: 8 },
});
