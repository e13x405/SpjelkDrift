// Fanen «Nå»: det neste du skal gjøre, og én stor knapp. Utkall svares rett på kortet, ruten man kjørte sist
// er valgt (bytt med ett trykk), og dagens oppgaver står under. «Meld» er alltid en rolig knapp nederst.
// Uten brøyting (modulen av, eller en rolle som ikke kjører) er oppgavene hovedhandlingen i stedet.
// Timer, maskiner, steder, skann og konto ligger under «Meg».
import type { Schemas } from "@spjelkdrift/api";
import * as Haptics from "expo-haptics";
import { Redirect, router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import * as SecureStore from "expo-secure-store";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ikon } from "../../components/Ikon";
import { svarUtkall } from "../../lib/kjerne";
import { antallVentende, avviste as lesAvviste, glemAvviste, skrivMellomlager, tomAlt, vedEndring, type Avvist } from "../../lib/lager";
import { api, useSession } from "../../lib/session";
import { synkNa } from "../../lib/synk";
import { useTheme } from "../../lib/theme";
import { useTur } from "../../lib/tur";
import { useAvvik } from "../../lib/useAvvik";
import { useMeg } from "../../lib/useMeg";
import { frist, useOppgaver } from "../../lib/useOppgaver";

export default function Na() {
  const { orgId, setOrg } = useSession();
  const { c, radius, size } = useTheme();
  const { klar, tur, ruter, ventende, tilkoblet, start, oppfrisk } = useTur();
  const { me, org, setOrgData, rolle, modul, kanKjore, kanKalleUt } = useMeg();
  const [valgtRute, setValgtRute] = useState<string | null>(null);
  const [visRuter, setVisRuter] = useState(false);
  const [starter, setStarter] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);
  const [sok, setSok] = useState("");
  const [sistRute, setSistRute] = useState<string | null>(null);
  const [uleste, setUleste] = useState(0);
  const [avviste, setAvviste] = useState<Avvist[]>([]);
  const [utkall, setUtkall] = useState<Schemas["Callout"][]>([]);
  const [svart, setSvart] = useState<string[]>([]);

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

  // Ruten man kjørte sist er valgt på forhånd, så det vanlige er ett trykk på «Start tur».
  useEffect(() => {
    SecureStore.getItemAsync(SIST_RUTE)
      .then((id) => {
        setSistRute(id);
        if (id) setValgtRute((v) => v ?? id);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (orgId) void oppfrisk();
  }, [orgId]);

  // Utkall og uleste varsler hentes hver gang fanen vises.
  useFocusEffect(
    useCallback(() => {
      if (!orgId) return;
      const header = { "x-org-id": orgId };
      api
        .GET("/api/utkall", { params: { header } })
        .then(({ data }) => setUtkall(data ?? []))
        .catch(() => {});
      api
        .GET("/api/varsler", { params: { header } })
        .then(({ data }) => setUleste(data?.unread ?? 0))
        .catch(() => {});
    }, [orgId]),
  );

  if (klar && tur) return <Redirect href="/tur" />;
  if (rolle === "kunde") return <Redirect href="/kunde" />;

  const ubesvarteUtkall = utkall.filter(
    (u) => !svart.includes(u.id) && u.answers.some((a) => a.user_id === me?.user.id && a.answer === "venter"),
  );

  async function svar(u: Schemas["Callout"], answer: "ja" | "nei") {
    setSvart((s) => [...s, u.id]);
    if (answer === "ja" && u.route_id) setValgtRute(u.route_id);
    await svarUtkall(u.id, answer);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    void synkNa();
  }

  // Bytt bedrift. Køen sendes med bedriften som er valgt når den sendes, så den må være tom først.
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

  // En rute som er borte (slettet) skal ikke bli stående valgt.
  const valgtFinnes = valgtRute === null || ruter.some((r) => r.id === valgtRute);
  const rute = valgtFinnes ? ruter.find((r) => r.id === valgtRute) : undefined;

  async function startTur() {
    setStarter(true);
    setFeil(null);
    const melding = await start(rute ?? null);
    if (!melding) void SecureStore.setItemAsync(SIST_RUTE, rute?.id ?? "").catch(() => {});
    setStarter(false);
    if (melding) setFeil(melding);
    else router.replace("/tur");
  }

  const ord = sok.toLocaleLowerCase("nb").split(/\s+/).filter(Boolean);
  const sorterteRuter = ruter
    .filter((r) => ord.every((o) => r.name.toLocaleLowerCase("nb").includes(o)))
    .sort((a, b) => Number(b.id === sistRute) - Number(a.id === sistRute));

  const kort = { backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.card };
  const rad = (valgt: boolean) => [
    styles.rad,
    { borderRadius: radius.control, minHeight: size.touchTarget, borderColor: valgt ? c.action : c.line, backgroundColor: valgt ? c.accentBg : c.surface },
  ];
  const sekundar = [styles.sekundar, { borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget + 4 }];
  const visOppgaver = aktiveOppgaver.slice(0, 3);

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={styles.topp}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.tittel, { color: c.text }]}>{me ? `Hei, ${me.user.name.split(" ")[0]}` : " "}</Text>
          {(me?.organizations.length ?? 0) > 1 ? (
            <Pressable accessibilityRole="button" onPress={byttBedrift} style={{ minHeight: 32, justifyContent: "center" }}>
              <Text style={{ color: c.muted, fontSize: 15 }}>
                {org?.name ?? " "} · <Text style={{ color: c.link }}>Bytt</Text>
              </Text>
            </Pressable>
          ) : (
            <Text style={{ color: c.muted, fontSize: 15 }}>{org?.name ?? " "}</Text>
          )}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uleste > 0 ? `Varsler, ${uleste} nye` : "Varsler"}
          onPress={() => router.push("/varsler")}
          style={[styles.bjelle, { width: size.touchTarget, height: size.touchTarget }]}
        >
          <Ikon navn="bjelle" farge={c.text} str={24} />
          {uleste > 0 && (
            <View style={[styles.prikk, { backgroundColor: c.crit }]}>
              <Text style={{ color: c.surface, fontSize: 11, fontWeight: "700" }}>{uleste > 9 ? "9+" : uleste}</Text>
            </View>
          )}
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.innhold}>
        {!tilkoblet && (
          <Text style={[styles.merknad, { color: c.warn, backgroundColor: c.warnBg, borderRadius: radius.control }]}>
            Ingen dekning. Du kan starte turen likevel, den sendes når du er på nett igjen.
          </Text>
        )}

        {ubesvarteUtkall.map((u) => (
          <View key={u.id} style={[styles.kort, kort, { borderColor: c.action }]}>
            <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: "/utkall/[id]", params: { id: u.id } })} style={{ gap: 4 }}>
              <Text style={{ color: c.text, fontSize: 17, fontWeight: "700" }}>
                {u.route_name ? `Utkall: ${u.route_name}` : "Utkall"}
                {u.created_by_name ? ` fra ${u.created_by_name.split(" ")[0]}` : ""}
              </Text>
              <Text style={{ color: c.text, fontSize: 16 }}>{u.message}</Text>
            </Pressable>
            <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
              <Pressable accessibilityRole="button" onPress={() => void svar(u, "ja")} style={[sekundar, { flex: 1 }]}>
                <Text style={{ color: c.text, fontSize: 17, fontWeight: "700" }}>Kommer</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => void svar(u, "nei")} style={[sekundar, { flex: 1 }]}>
                <Text style={{ color: c.muted, fontSize: 17, fontWeight: "600" }}>Kan ikke</Text>
              </Pressable>
            </View>
          </View>
        ))}

        {kanKjore && (
          <View style={[styles.kort, kort]}>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.muted, fontSize: 14 }}>Rute</Text>
                <Text style={{ color: c.text, fontSize: 19, fontWeight: "700" }}>{rute?.name ?? "Uten rute"}</Text>
                {rute && (
                  <Text style={{ color: c.muted, fontSize: 14 }}>
                    {rute.site_ids.length} steder{rute.id === sistRute ? " · sist kjørt" : ""}
                  </Text>
                )}
              </View>
              <Pressable accessibilityRole="button" onPress={() => setVisRuter((v) => !v)} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
                <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>{visRuter ? "Lukk" : "Bytt rute"}</Text>
              </Pressable>
            </View>
            {visRuter && (
              <View style={{ gap: 8, marginTop: 12 }}>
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
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ selected: !rute }}
                  onPress={() => {
                    setValgtRute(null);
                    setVisRuter(false);
                  }}
                  style={rad(!rute)}
                >
                  <Text style={[styles.radTekst, { color: c.text }]}>Uten rute</Text>
                </Pressable>
                {sorterteRuter.map((r) => (
                  <Pressable
                    key={r.id}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: rute?.id === r.id }}
                    onPress={() => {
                      setValgtRute(r.id);
                      setVisRuter(false);
                    }}
                    style={rad(rute?.id === r.id)}
                  >
                    <Text style={[styles.radTekst, { color: c.text }]}>{r.name}</Text>
                    <Text style={{ color: c.muted, fontSize: 15 }}>
                      {r.site_ids.length} steder{r.id === sistRute ? " · sist kjørt" : ""}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>
        )}

        {(visOppgaver.length > 0 || avvikARette > 0 || kanKalleUt) && (
          <Text style={[styles.overskrift, { color: c.muted }]}>I dag</Text>
        )}
        {kanKalleUt && (
          <Pressable accessibilityRole="button" onPress={() => router.push("/ny-utkall")} style={rad(false)}>
            <Text style={[styles.radTekst, { color: c.text }]}>Kall ut sjåfører</Text>
            <Ikon navn="hopp" farge={c.muted} str={18} />
          </Pressable>
        )}
        {visOppgaver.map((o) => {
          const f = frist(o.due_date);
          const under = [o.site_name, f?.tekst].filter(Boolean).join(" · ");
          return (
            <Pressable key={o.id} accessibilityRole="button" onPress={() => router.push({ pathname: "/oppgave/[id]", params: { id: o.id } })} style={rad(false)}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.radTekst, { color: c.text }]}>{o.title}</Text>
                {!!under && <Text style={{ color: f?.over ? c.crit : c.muted, fontSize: 14 }}>{under}</Text>}
              </View>
              <Ikon navn="hopp" farge={c.muted} str={18} />
            </Pressable>
          );
        })}
        {aktiveOppgaver.length > visOppgaver.length && (
          <Pressable accessibilityRole="button" onPress={() => router.push("/oppgaver")} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
            <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>Alle {aktiveOppgaver.length} oppgaver</Text>
          </Pressable>
        )}
        {avvikARette > 0 && (
          <Pressable accessibilityRole="button" onPress={() => router.push("/apne-avvik")} style={rad(false)}>
            <Text style={[styles.radTekst, { color: c.text }]}>Avvik å rette</Text>
            <Text style={{ color: c.muted, fontSize: 15 }}>{avvikARette}</Text>
          </Pressable>
        )}

        {avviste.length > 0 && (
          <View style={[styles.kort, { backgroundColor: c.critBg, borderColor: c.critBg, borderRadius: radius.card }]}>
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
        {ventende > 0 && <Text style={{ color: c.muted, fontSize: 15 }}>{ventende} punkter fra forrige tur venter på å bli sendt.</Text>}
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
        {rolle !== "leser" && (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: "/avvik", params: { meld: "1", hms: modul("hms") ? "1" : "" } })}
            style={sekundar}
          >
            <Ikon navn="pluss" farge={c.text} str={20} />
            <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>Meld</Text>
          </Pressable>
        )}
      </View>
    </SafeAreaView>
  );
}

const SIST_RUTE = "sd.sist.rute";

const styles = StyleSheet.create({
  topp: { flexDirection: "row", alignItems: "center", paddingHorizontal: 20, paddingTop: 8, paddingBottom: 4 },
  bjelle: { alignItems: "center", justifyContent: "center" },
  prikk: { position: "absolute", top: 6, right: 4, minWidth: 18, height: 18, borderRadius: 9, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  innhold: { padding: 20, paddingTop: 8, gap: 10 },
  tittel: { fontSize: 26, fontWeight: "800" },
  kort: { borderWidth: 1, padding: 16, gap: 4 },
  overskrift: { fontSize: 14, fontWeight: "600", marginTop: 6 },
  sok: { borderWidth: 1, paddingHorizontal: 16, fontSize: 17 },
  rad: { borderWidth: 1, paddingHorizontal: 16, paddingVertical: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  radTekst: { fontSize: 17, fontWeight: "600" },
  merknad: { padding: 12, fontSize: 15 },
  bunn: { padding: 16, paddingBottom: 12, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  knapp: { flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" },
  knappTekst: { fontSize: 19, fontWeight: "700" },
  sekundar: { borderWidth: 1, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center" },
});
