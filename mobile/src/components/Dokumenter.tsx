// Dokumentene for stedet (bruksanvisninger, tegninger, kontrollrapporter), så feltarbeideren har dem
// ute. Et dokument som er åpnet én gang ligger på telefonen og kan åpnes igjen uten dekning.
import { Directory, File, Paths } from "expo-file-system";
import { useEffect, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { hent } from "../lib/sesongdrift";
import { api, baseUrl, hentLegitimasjon } from "../lib/session";
import { useTheme } from "../lib/theme";

// Feltene vi bruker fra GET /api/steder/{id}/dokumenter.
type Dokument = { id: string; filename: string; title: string; category?: string | null; object_name?: string | null };

const mappe = () => {
  const d = new Directory(Paths.document, "dokumenter");
  if (!d.exists) d.create({ intermediates: true });
  return d;
};

const lokalFil = (d: Dokument) => new File(mappe(), `${d.id}-${d.filename.replace(/[^\w.\-æøåÆØÅ ]/g, "_")}`);

export function Dokumenter({ stedId }: { stedId: string }) {
  const { c, radius, size } = useTheme();
  const [dokumenter, setDokumenter] = useState<Dokument[] | null>(null);
  const [apner, setApner] = useState<string | null>(null);

  useEffect(() => {
    let aktiv = true;
    hent(({ signal, header }) => api.GET("/api/steder/{id}/dokumenter", { params: { header, path: { id: stedId } }, signal }))
      .then((d) => aktiv && setDokumenter(d as unknown as Dokument[]))
      .catch(() => aktiv && setDokumenter(null)); // Uten dekning eller uten tilgang: vis ingenting.
    return () => {
      aktiv = false;
    };
  }, [stedId]);

  async function apne(d: Dokument) {
    setApner(d.id);
    try {
      const fil = lokalFil(d);
      if (!fil.exists) {
        const leg = await hentLegitimasjon();
        if (!leg) return;
        await File.downloadFileAsync(`${baseUrl}/api/dokumenter/${d.id}`, fil, {
          headers: { Authorization: `Bearer ${leg.token}`, "x-org-id": leg.orgId },
          idempotent: true,
        });
      }
      await fil.preview();
    } catch {
      Alert.alert("Kunne ikke åpne dokumentet", "Sjekk dekningen og prøv igjen.");
    } finally {
      setApner(null);
    }
  }

  if (!dokumenter?.length) return null;
  return (
    <View style={{ gap: 8, marginTop: 16 }}>
      <Text style={[styles.overskrift, { color: c.muted }]}>Dokumenter</Text>
      {dokumenter.map((d) => (
        <Pressable
          key={d.id}
          accessibilityRole="button"
          onPress={() => apne(d)}
          style={[styles.rad, { borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget }]}
        >
          <Text style={{ color: c.text, fontSize: 16, fontWeight: "600", flexShrink: 1 }}>{d.title}</Text>
          <Text style={{ color: c.muted, fontSize: 14 }}>
            {apner === d.id ? "Åpner …" : [d.category, d.object_name].filter(Boolean).join(" · ")}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  overskrift: { fontSize: 12, fontWeight: "700", letterSpacing: 0.7, textTransform: "uppercase" },
  rad: { borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, justifyContent: "center", gap: 2 },
});
