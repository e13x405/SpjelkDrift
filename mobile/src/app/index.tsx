// Startskjermen for sjåføren: velg rute (valgfritt) og start turen med ett trykk.
import type { Schemas } from "@spjelkdrift/api";
import { Redirect, router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ikon } from "../components/Ikon";
import { tomAlt } from "../lib/lager";
import { api, useSession } from "../lib/session";
import { useTheme } from "../lib/theme";
import { useTur } from "../lib/tur";

export default function Hjem() {
  const { orgId, setOrg, signOut } = useSession();
  const { c, radius, size } = useTheme();
  const { klar, tur, ruter, ventende, tilkoblet, start, oppfrisk } = useTur();
  const [me, setMe] = useState<Schemas["MeResponse"] | null>(null);
  const [org, setOrgData] = useState<Schemas["OrgResponse"] | null>(null);
  const [valgtRute, setValgtRute] = useState<string | null>(null);
  const [starter, setStarter] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);

  useEffect(() => {
    api.GET("/api/me").then(({ data, response }) => {
      if (response.status === 401) return signOut();
      if (!data) return;
      setMe(data);
      const first = data.organizations[0]?.organization_id;
      if (!orgId && first) setOrg(first);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!orgId) return;
    api.GET("/api/org", { params: { header: { "x-org-id": orgId } } }).then(({ data }) => setOrgData(data ?? null)).catch(() => {});
    void oppfrisk();
  }, [orgId]);

  if (klar && tur) return <Redirect href="/tur" />;

  const modulInfo = org?.modules.find((m) => m.module === "sesongdrift");
  const avslatt = modulInfo && !modulInfo.enabled;

  // Ingen tur- eller GPS-data skal ligge igjen på telefonen for neste bruker.
  async function loggUt() {
    await tomAlt();
    await signOut();
  }

  async function startTur() {
    setStarter(true);
    setFeil(null);
    const melding = await start(ruter.find((r) => r.id === valgtRute) ?? null);
    setStarter(false);
    if (melding) setFeil(melding);
    else router.replace("/tur");
  }

  const rad = (valgt: boolean) => [
    styles.rad,
    { borderRadius: radius.control, minHeight: size.touchTarget, borderColor: valgt ? c.action : c.line, backgroundColor: valgt ? c.accentBg : c.surface },
  ];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold}>
        <Text style={[styles.tittel, { color: c.text }]}>{me ? `Hei, ${me.user.name.split(" ")[0]}` : " "}</Text>
        <Text style={{ color: c.muted, fontSize: 15 }}>{org?.name ?? " "}</Text>

        {!tilkoblet && (
          <Text style={[styles.merknad, { color: c.warn, backgroundColor: c.warnBg, borderRadius: radius.control }]}>
            Ingen dekning. Du kan starte turen likevel, den sendes når du er på nett igjen.
          </Text>
        )}

        {avslatt ? (
          <Text style={[styles.merknad, { color: c.text, backgroundColor: c.surface, borderRadius: radius.control }]}>
            Brøyting er ikke slått på for {org?.name}. Be en administrator slå på modulen.
          </Text>
        ) : (
          <View style={{ gap: 8, marginTop: 16 }}>
            <Text style={[styles.overskrift, { color: c.muted }]}>Rute</Text>
            <Pressable accessibilityRole="radio" accessibilityState={{ selected: valgtRute === null }} onPress={() => setValgtRute(null)} style={rad(valgtRute === null)}>
              <Text style={[styles.radTekst, { color: c.text }]}>Uten rute</Text>
            </Pressable>
            {ruter.map((r) => (
              <Pressable key={r.id} accessibilityRole="radio" accessibilityState={{ selected: valgtRute === r.id }} onPress={() => setValgtRute(r.id)} style={rad(valgtRute === r.id)}>
                <Text style={[styles.radTekst, { color: c.text }]}>{r.name}</Text>
                <Text style={{ color: c.muted, fontSize: 15 }}>{r.site_ids.length} steder</Text>
              </Pressable>
            ))}
          </View>
        )}

        {ventende > 0 && (
          <Text style={{ color: c.muted, fontSize: 15, marginTop: 8 }}>{ventende} punkter fra forrige tur venter på å bli sendt.</Text>
        )}
      </ScrollView>

      <View style={[styles.bunn, { borderColor: c.line }]}>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        <Pressable
          accessibilityRole="button"
          onPress={startTur}
          disabled={starter || !klar || !!avslatt}
          style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton + 4, opacity: starter || avslatt ? 0.5 : 1 }]}
        >
          <Ikon navn="spill" farge={c.onAction} str={20} />
          <Text style={[styles.knappTekst, { color: c.onAction }]}>{starter ? "Starter …" : "Start tur"}</Text>
        </Pressable>
        <Pressable onPress={loggUt} disabled={ventende > 0} style={[styles.sekundar, { minHeight: size.touchTarget }]}>
          <Text style={{ color: ventende > 0 ? c.muted : c.link, fontSize: 15 }}>
            {ventende > 0 ? "Logg ut (venter på sending)" : "Logg ut"}
          </Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 24, gap: 4 },
  tittel: { fontSize: 28, fontWeight: "700" },
  overskrift: { fontSize: 12, fontWeight: "700", letterSpacing: 0.7, textTransform: "uppercase" },
  rad: { borderWidth: 1, paddingHorizontal: 16, paddingVertical: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  radTekst: { fontSize: 17, fontWeight: "600" },
  merknad: { padding: 12, fontSize: 15, marginTop: 12 },
  bunn: { padding: 16, paddingBottom: 8, gap: 4, borderTopWidth: StyleSheet.hairlineWidth },
  knapp: { flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" },
  knappTekst: { fontSize: 19, fontWeight: "700" },
  sekundar: { alignItems: "center", justifyContent: "center" },
});
