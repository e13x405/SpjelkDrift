// Varslene mine: det samme som kommer som push, så ingenting går tapt om push ikke kom fram.
// Trykk åpner skjermen varselet gjelder. Alle merkes som lest når listen er åpnet.
import type { Schemas } from "@spjelkdrift/api";
import { router, type Href } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { api, useSession } from "../lib/session";
import { useTheme } from "../lib/theme";

function naar(iso: string): string {
  return new Date(iso).toLocaleString("nb-NO", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export default function Varsler() {
  const { orgId } = useSession();
  const { c, radius, size } = useTheme();
  const [liste, setListe] = useState<Schemas["NotificationList"] | null>(null);
  const [laster, setLaster] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);

  const hent = useCallback(async () => {
    if (!orgId) return;
    const header = { "x-org-id": orgId };
    setLaster(true);
    try {
      const { data } = await api.GET("/api/varsler", { params: { header } });
      if (!data) return setFeil("Fikk ikke hentet varslene.");
      setListe(data);
      setFeil(null);
      if (data.unread > 0) void api.POST("/api/varsler/lest", { params: { header }, body: {} }).catch(() => {});
    } catch {
      setFeil("Ingen kontakt med serveren. Dra ned for å prøve igjen.");
    } finally {
      setLaster(false);
    }
  }, [orgId]);

  useEffect(() => {
    void hent();
  }, [hent]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold} refreshControl={<RefreshControl refreshing={laster} onRefresh={hent} />}>
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
          <Text style={{ color: c.link, fontSize: 17 }}>Tilbake</Text>
        </Pressable>
        <Text style={[styles.tittel, { color: c.text }]}>Varsler</Text>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        {liste && liste.items.length === 0 && <Text style={{ color: c.muted, fontSize: 16 }}>Ingen varsler ennå.</Text>}
        {liste?.items.map((v) => (
          <Pressable
            key={v.id}
            accessibilityRole="button"
            disabled={!v.path}
            onPress={() => v.path && router.push(v.path as Href)}
            style={[
              styles.kort,
              { borderColor: v.read ? c.line : c.action, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget },
            ]}
          >
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
              <Text style={{ color: c.text, fontSize: 16, fontWeight: v.read ? "500" : "700", flexShrink: 1 }}>{v.title}</Text>
              <Text style={{ color: c.muted, fontSize: 13 }}>{naar(v.created_at)}</Text>
            </View>
            {!!v.body && <Text style={{ color: c.text, fontSize: 15 }}>{v.body}</Text>}
          </Pressable>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 8 },
  tittel: { fontSize: 26, fontWeight: "700", marginBottom: 4 },
  kort: { borderWidth: 1, padding: 14, gap: 4, justifyContent: "center" },
  merknad: { padding: 12, fontSize: 15 },
});
