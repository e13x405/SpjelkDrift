import type { Schemas } from "@spjelkdrift/api";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { api, useSession } from "../lib/session";
import { useTheme } from "../lib/theme";

export default function Home() {
  const { orgId, setOrg, signOut } = useSession();
  const { c, radius } = useTheme();
  const [me, setMe] = useState<Schemas["MeResponse"] | null>(null);
  const [org, setOrgData] = useState<Schemas["OrgResponse"] | null>(null);

  useEffect(() => {
    api.GET("/api/me").then(({ data, response }) => {
      if (response.status === 401) return signOut();
      if (!data) return;
      setMe(data);
      const first = data.organizations[0]?.organization_id;
      if (!orgId && first) setOrg(first);
    });
  }, []);

  useEffect(() => {
    if (!orgId) return;
    api.GET("/api/org", { params: { header: { "x-org-id": orgId } } }).then(({ data }) => setOrgData(data ?? null));
  }, [orgId]);

  const card = { backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.card };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.title, { color: c.text }]}>{me ? `Hei, ${me.user.name}` : " "}</Text>
        <Text style={{ color: c.muted }}>{org?.name}</Text>
        <View style={[styles.card, card]}>
          <Text style={{ color: c.muted, marginBottom: 8 }}>Moduler som er på</Text>
          {org?.modules.filter((m) => m.enabled).map((m) => (
            <Text key={m.module} style={{ color: c.text, fontSize: 17, paddingVertical: 6 }}>
              {m.name}
            </Text>
          ))}
          {org && !org.modules.some((m) => m.enabled) && <Text style={{ color: c.text }}>Bare kjernen</Text>}
        </View>
        <Pressable onPress={signOut} style={[styles.secondary, { borderColor: c.line, borderRadius: radius.control }]}>
          <Text style={{ color: c.text, fontSize: 17 }}>Logg ut</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 24, gap: 12 },
  title: { fontSize: 28, fontWeight: "600" },
  card: { borderWidth: 1, padding: 20, marginTop: 8 },
  secondary: { borderWidth: 1, minHeight: 48, alignItems: "center", justifyContent: "center", marginTop: 12 },
});
