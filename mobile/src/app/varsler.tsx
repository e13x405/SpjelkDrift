// Varslene mine: det samme som kommer som push, så ingenting går tapt om push ikke kom fram.
// Trykk åpner skjermen varselet gjelder. Alle merkes som lest når listen er åpnet.
import type { Schemas } from "@spjelkdrift/api";
import { router, type Href } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { api, useSession } from "../lib/session";
import { useTheme } from "../lib/theme";
import { naar } from "../lib/useStart";
import { Gruppe, Rad, Tom } from "../components/Liste";
import { Tilbake } from "../components/Tilbake";

export default function Varsler() {
  const { orgId } = useSession();
  const { c, radius } = useTheme();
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
        <Tilbake />
        <Text style={[styles.tittel, { color: c.text }]}>Varsler</Text>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        {liste?.items.length === 0 && <Tom ikon="bjelle" tittel="Ingen varsler" />}
        {!!liste?.items.length && (
          <Gruppe>
            {liste.items.map((v) => (
              <Rad
                key={v.id}
                ikon={<View accessibilityLabel={v.read ? undefined : "Nytt"} style={[styles.prikk, { backgroundColor: v.read ? "transparent" : c.link }]} />}
                tittel={v.title}
                under={
                  <>
                    {!!v.body && <Text style={{ color: c.text, fontSize: 15 }} numberOfLines={3}>{v.body}</Text>}
                    <Text style={{ color: c.muted, fontSize: 14 }}>{naar(v.created_at)}</Text>
                  </>
                }
                onPress={v.path ? () => router.push(v.path as Href) : undefined}
              />
            ))}
          </Gruppe>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 8 },
  tittel: { fontSize: 34, fontWeight: "700", letterSpacing: -0.8, marginBottom: 4 },
  prikk: { width: 10, height: 10, borderRadius: 5 },
  merknad: { padding: 12, fontSize: 15 },
});
