// Startskjermen: velg rute (valgfritt) og start turen med ett trykk. Uten brøyting (modulen av, eller en
// rolle som ikke kjører) er oppgavene hovedhandlingen i stedet.
import type { Schemas } from "@spjelkdrift/api";
import { Redirect, router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import * as SecureStore from "expo-secure-store";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ikon } from "../components/Ikon";
import { antallVentende, avviste as lesAvviste, glemAvviste, skrivMellomlager, tomAlt, vedEndring, type Avvist } from "../lib/lager";
import { api, useSession } from "../lib/session";
import { useTheme } from "../lib/theme";
import { useTur } from "../lib/tur";
import { useAvvik } from "../lib/useAvvik";
import { useMaskiner } from "../lib/useMaskiner";
import { useOppgaver } from "../lib/useOppgaver";

export default function Hjem() {
  const { orgId, setOrg, signOut } = useSession();
  const { c, radius, size } = useTheme();
  const { klar, tur, ruter, ventende, tilkoblet, start, oppfrisk } = useTur();
  const [me, setMe] = useState<Schemas["MeResponse"] | null>(null);
  const [org, setOrgData] = useState<Schemas["OrgResponse"] | null>(null);
  const [valgtRute, setValgtRute] = useState<string | null>(null);
  const [starter, setStarter] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);
  const [sok, setSok] = useState("");
  const [sistRute, setSistRute] = useState<string | null>(null);
  const [uleste, setUleste] = useState(0);
  const [avviste, setAvviste] = useState<Avvist[]>([]);
  const [utkall, setUtkall] = useState<Schemas["Callout"][]>([]);

  // Det serveren avviste fra køen, så ingen tror at noe er lagret når det ikke er det.
  useEffect(() => {
    const les = () => void lesAvviste().then(setAvviste);
    les();
    return vedEndring(les);
  }, []);
  const { oppgaver } = useOppgaver();
  const aktiveOppgaver = oppgaver.filter((o) => o.status === "apen" || o.status === "pagar");
  const { avvik } = useAvvik();
  const avvikARette = avvik.filter((a) => a.can_close).length;
  const { maskiner } = useMaskiner();
  const maskinerMedVarsel = maskiner.filter((m) => m.service_status !== "ok" || m.eu_status !== "ok").length;

  // Ruten man kjørte sist er valgt på forhånd og står øverst, så det vanlige er ett trykk på «Start tur».
  useEffect(() => {
    SecureStore.getItemAsync(SIST_RUTE).then((id) => {
      setSistRute(id);
      if (id) setValgtRute((v) => v ?? id);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    api.GET("/api/me").then(({ data, response }) => {
      if (response.status === 401) return signOut();
      if (!data) return;
      setMe(data);
      // Huskes så andre skjermer vet rollen uten dekning (f.eks. «Ny oppgave» for ledere).
      void skrivMellomlager("meg", data);
      const first = data.organizations[0]?.organization_id;
      if (!orgId && first) setOrg(first);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!orgId) return;
    api.GET("/api/org", { params: { header: { "x-org-id": orgId } } }).then(({ data }) => setOrgData(data ?? null)).catch(() => {});
    void oppfrisk();
  }, [orgId]);

  // Utkall jeg ikke har svart på, hentet hver gang startskjermen vises (som varslene under).
  useFocusEffect(
    useCallback(() => {
      if (!orgId) return;
      api
        .GET("/api/utkall", { params: { header: { "x-org-id": orgId } } })
        .then(({ data }) => setUtkall(data ?? []))
        .catch(() => {});
    }, [orgId]),
  );

  // Antall uleste varsler, hentet på nytt hver gang startskjermen vises.
  useFocusEffect(
    useCallback(() => {
      if (!orgId) return;
      api
        .GET("/api/varsler", { params: { header: { "x-org-id": orgId } } })
        .then(({ data }) => setUleste(data?.unread ?? 0))
        .catch(() => {});
    }, [orgId]),
  );

  if (klar && tur) return <Redirect href="/tur" />;

  const modulInfo = org?.modules.find((m) => m.module === "sesongdrift");
  const avslatt = modulInfo && !modulInfo.enabled;
  const timerPa = !!org?.modules.find((m) => m.module === "timer")?.enabled;
  const rolle = me?.organizations.find((o) => o.organization_id === orgId)?.role;
  if (rolle === "kunde") return <Redirect href="/kunde" />;
  const ubesvarteUtkall = utkall.filter((u) => u.answers.some((a) => a.user_id === me?.user.id && a.answer === "venter"));
  const kanKalleUt = !avslatt && !!modulInfo && (rolle === "administrator" || rolle === "driftsleder");
  const hmsPa = !!org?.modules.find((m) => m.module === "hms")?.enabled && rolle !== "leser";
  // Til organisasjon og rolle er hentet, vises tur-knappen som før (offline-start skal virke).
  const kanKjore =
    !avslatt && (!rolle || rolle === "administrator" || rolle === "driftsleder" || rolle === "feltarbeider" || rolle === "leverandor");
  const kanForeOvelse =
    !!org?.modules.find((m) => m.module === "brannvern")?.enabled &&
    (rolle === "administrator" || rolle === "driftsleder" || rolle === "brannvernleder");

  // Ingen tur- eller GPS-data skal ligge igjen på telefonen for neste bruker.
  async function loggUt() {
    await tomAlt();
    await signOut();
  }

  // Bytt bedrift. Køen sendes med bedriften som er valgt når den sendes, så den må være tom først.
  // Lister og mellomlager fra forrige bedrift tømmes, så ingenting blandes.
  function byttBedrift() {
    const andre = me?.organizations.filter((o) => o.organization_id !== orgId) ?? [];
    Alert.alert("Bytt bedrift", undefined, [
      ...andre.map((o) => ({
        text: o.organization_name,
        onPress: async () => {
          if ((await antallVentende()) > 0) {
            Alert.alert("Vent litt", "Noe er ikke sendt ennå. Bytt bedrift når telefonen har sendt alt.");
            return;
          }
          await tomAlt();
          if (me) await skrivMellomlager("meg", me);
          setOrgData(null);
          setUtkall([]);
          setValgtRute(null);
          await setOrg(o.organization_id);
        },
      })),
      { text: "Avbryt", style: "cancel" as const },
    ]);
  }

  async function startTur() {
    setStarter(true);
    setFeil(null);
    const melding = await start((valgtFinnes && ruter.find((r) => r.id === valgtRute)) || null);
    if (!melding) void SecureStore.setItemAsync(SIST_RUTE, valgtRute ?? "").catch(() => {});
    setStarter(false);
    if (melding) setFeil(melding);
    else router.replace("/tur");
  }

  const ord = sok.toLocaleLowerCase("nb").split(/\s+/).filter(Boolean);
  const sorterteRuter = ruter
    .filter((r) => ord.every((o) => r.name.toLocaleLowerCase("nb").includes(o)))
    .sort((a, b) => Number(b.id === sistRute) - Number(a.id === sistRute));
  // En rute som er borte (slettet) skal ikke bli stående valgt.
  const valgtFinnes = valgtRute === null || ruter.some((r) => r.id === valgtRute);

  const rad = (valgt: boolean) => [
    styles.rad,
    { borderRadius: radius.control, minHeight: size.touchTarget, borderColor: valgt ? c.action : c.line, backgroundColor: valgt ? c.accentBg : c.surface },
  ];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold}>
        <Text style={[styles.tittel, { color: c.text }]}>{me ? `Hei, ${me.user.name.split(" ")[0]}` : " "}</Text>
        {(me?.organizations.length ?? 0) > 1 ? (
          <Pressable accessibilityRole="button" onPress={byttBedrift} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
            <Text style={{ color: c.muted, fontSize: 15 }}>
              {org?.name ?? " "} · <Text style={{ color: c.link }}>Bytt bedrift</Text>
            </Text>
          </Pressable>
        ) : (
          <Text style={{ color: c.muted, fontSize: 15 }}>{org?.name ?? " "}</Text>
        )}
        {uleste > 0 && (
          <Pressable accessibilityRole="button" onPress={() => router.push("/varsler")} style={[rad(true), { marginTop: 12 }]}>
            <Text style={[styles.radTekst, { color: c.text }]}>Varsler</Text>
            <Text style={{ color: c.text, fontSize: 15, fontWeight: "600" }}>{uleste} nye</Text>
          </Pressable>
        )}

        {!tilkoblet && (
          <Text style={[styles.merknad, { color: c.warn, backgroundColor: c.warnBg, borderRadius: radius.control }]}>
            Ingen dekning. Du kan starte turen likevel, den sendes når du er på nett igjen.
          </Text>
        )}

        {ubesvarteUtkall.map((u) => (
          <Pressable
            key={u.id}
            accessibilityRole="button"
            onPress={() => router.push({ pathname: "/utkall/[id]", params: { id: u.id } })}
            style={[styles.utkall, { backgroundColor: c.accentBg, borderColor: c.action, borderRadius: radius.card }]}
          >
            <Text style={{ color: c.text, fontSize: 17, fontWeight: "700" }}>{u.route_name ? `Utkall: ${u.route_name}` : "Utkall"}</Text>
            <Text style={{ color: c.text, fontSize: 16 }}>{u.message}</Text>
            <Text style={{ color: c.link, fontSize: 15, fontWeight: "600" }}>Svar nå</Text>
          </Pressable>
        ))}

        {kanKjore && (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push("/oppgaver")}
            style={[rad(false), { marginTop: 16 }]}
          >
            <Text style={[styles.radTekst, { color: c.text }]}>Oppgaver</Text>
            <Text style={{ color: c.muted, fontSize: 15 }}>
              {aktiveOppgaver.length === 0 ? "Ingen nå" : `${aktiveOppgaver.length} å gjøre`}
            </Text>
          </Pressable>
        )}
        {!kanKjore && <View style={{ height: 8 }} />}

        <Pressable accessibilityRole="button" onPress={() => router.push("/skann")} style={[rad(false), { marginTop: 8 }]}>
          <Text style={[styles.radTekst, { color: c.text }]}>Skann etikett</Text>
          <Text style={{ color: c.muted, fontSize: 15 }}>QR-kode på brannslukker, sluk og lignende</Text>
        </Pressable>

        {rolle !== "leser" && (
          <Pressable accessibilityRole="button" onPress={() => router.push("/steder")} style={[rad(false), { marginTop: 8 }]}>
            <Text style={[styles.radTekst, { color: c.text }]}>Steder</Text>
            <Text style={{ color: c.muted, fontSize: 15 }}>Adresse, objekter og avvik uten tur</Text>
          </Pressable>
        )}

        {avvikARette > 0 && (
          <Pressable accessibilityRole="button" onPress={() => router.push("/apne-avvik")} style={[rad(false), { marginTop: 8 }]}>
            <Text style={[styles.radTekst, { color: c.text }]}>Avvik å rette</Text>
            <Text style={{ color: c.muted, fontSize: 15 }}>{avvikARette}</Text>
          </Pressable>
        )}

        {maskiner.length > 0 && (
          <Pressable accessibilityRole="button" onPress={() => router.push("/maskiner")} style={[rad(false), { marginTop: 8 }]}>
            <Text style={[styles.radTekst, { color: c.text }]}>Maskiner</Text>
            {maskinerMedVarsel > 0 && <Text style={{ color: c.muted, fontSize: 15 }}>{maskinerMedVarsel} trenger oppfølging</Text>}
          </Pressable>
        )}

        {timerPa && (
          <Pressable accessibilityRole="button" onPress={() => router.push("/timer")} style={[rad(false), { marginTop: 8 }]}>
            <Text style={[styles.radTekst, { color: c.text }]}>Mine timer</Text>
          </Pressable>
        )}

        {kanKalleUt && (
          <Pressable accessibilityRole="button" onPress={() => router.push("/ny-utkall")} style={[rad(false), { marginTop: 8 }]}>
            <Text style={[styles.radTekst, { color: c.text }]}>Kall ut sjåfører</Text>
          </Pressable>
        )}

        {timerPa && (rolle === "administrator" || rolle === "driftsleder") && (
          <Pressable accessibilityRole="button" onPress={() => router.push("/godkjenn-timer")} style={[rad(false), { marginTop: 8 }]}>
            <Text style={[styles.radTekst, { color: c.text }]}>Godkjenn timer</Text>
          </Pressable>
        )}

        {hmsPa && (
          <Pressable accessibilityRole="button" onPress={() => router.push("/hendelse")} style={[rad(false), { marginTop: 8 }]}>
            <Text style={[styles.radTekst, { color: c.text }]}>Meld uønsket hendelse</Text>
          </Pressable>
        )}

        {kanForeOvelse && (
          <Pressable accessibilityRole="button" onPress={() => router.push("/ovelse")} style={[rad(false), { marginTop: 8 }]}>
            <Text style={[styles.radTekst, { color: c.text }]}>Før brannøvelse</Text>
          </Pressable>
        )}

        {kanKjore && (
          <View style={{ gap: 8, marginTop: 16 }}>
            <Text style={[styles.overskrift, { color: c.muted }]}>Rute</Text>
            <Pressable accessibilityRole="radio" accessibilityState={{ selected: valgtRute === null || !valgtFinnes }} onPress={() => setValgtRute(null)} style={rad(valgtRute === null || !valgtFinnes)}>
              <Text style={[styles.radTekst, { color: c.text }]}>Uten rute</Text>
            </Pressable>
            {ruter.length > 5 && (
              <TextInput
                value={sok}
                onChangeText={setSok}
                placeholder="Søk rute"
                placeholderTextColor={c.muted}
                autoCorrect={false}
                clearButtonMode="while-editing"
                style={[styles.sok, { color: c.text, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget }]}
              />
            )}
            {sorterteRuter.map((r) => (
              <Pressable key={r.id} accessibilityRole="radio" accessibilityState={{ selected: valgtRute === r.id }} onPress={() => setValgtRute(r.id)} style={rad(valgtRute === r.id)}>
                <Text style={[styles.radTekst, { color: c.text }]}>{r.name}</Text>
                <Text style={{ color: c.muted, fontSize: 15 }}>
                  {r.site_ids.length} steder{r.id === sistRute ? " · sist kjørt" : ""}
                </Text>
              </Pressable>
            ))}
          </View>
        )}

        {avviste.length > 0 && (
          <View style={[styles.avvist, { backgroundColor: c.critBg, borderRadius: radius.card }]}>
            <Text style={{ color: c.crit, fontSize: 16, fontWeight: "700" }}>
              {avviste.length === 1 ? "Dette ble ikke lagret" : `${avviste.length} ting ble ikke lagret`}
            </Text>
            {avviste.slice(0, 5).map((a) => (
              <Text key={a.tid + a.hva} style={{ color: c.text, fontSize: 15 }}>
                {a.hva}: {a.melding}
              </Text>
            ))}
            <Text style={{ color: c.text, fontSize: 15 }}>Før det inn på nytt, eller si fra til driftsleder.</Text>
            <Pressable accessibilityRole="button" onPress={() => void glemAvviste().then(() => setAvviste([]))} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
              <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>Skjul</Text>
            </Pressable>
          </View>
        )}

        {ventende > 0 && (
          <Text style={{ color: c.muted, fontSize: 15, marginTop: 8 }}>{ventende} punkter fra forrige tur venter på å bli sendt.</Text>
        )}
      </ScrollView>

      <View style={[styles.bunn, { borderColor: c.line }]}>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        {kanKjore ? (
          <Pressable
            accessibilityRole="button"
            onPress={startTur}
            disabled={starter || !klar}
            style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton + 4, opacity: starter ? 0.5 : 1 }]}
          >
            <Ikon navn="spill" farge={c.onAction} str={20} />
            <Text style={[styles.knappTekst, { color: c.onAction }]}>{starter ? "Starter …" : "Start tur"}</Text>
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push("/oppgaver")}
            style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton + 4 }]}
          >
            <Text style={[styles.knappTekst, { color: c.onAction }]}>
              {aktiveOppgaver.length === 0 ? "Oppgaver" : `Oppgaver (${aktiveOppgaver.length} å gjøre)`}
            </Text>
          </Pressable>
        )}
        <View style={{ flexDirection: "row", justifyContent: "center", gap: 24 }}>
          <Pressable accessibilityRole="button" onPress={() => router.push("/varsler")} style={[styles.sekundar, { minHeight: size.touchTarget }]}>
            <Text style={{ color: c.link, fontSize: 15 }}>Varsler</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => router.push("/konto")} style={[styles.sekundar, { minHeight: size.touchTarget }]}>
            <Text style={{ color: c.link, fontSize: 15 }}>Konto og kalender</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={loggUt} disabled={ventende > 0} style={[styles.sekundar, { minHeight: size.touchTarget }]}>
            <Text style={{ color: ventende > 0 ? c.muted : c.link, fontSize: 15 }}>
              {ventende > 0 ? "Logg ut (venter på sending)" : "Logg ut"}
            </Text>
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  );
}

const SIST_RUTE = "sd.sist.rute";

const styles = StyleSheet.create({
  avvist: { padding: 14, gap: 4, marginTop: 12 },
  utkall: { padding: 14, gap: 4, marginTop: 12, borderWidth: 1 },
  sok: { borderWidth: 1, paddingHorizontal: 16, fontSize: 17 },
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
