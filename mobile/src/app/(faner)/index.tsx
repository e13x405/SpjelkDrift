// Fanen «Nå»: ruten med kart, og én stor knapp. Ingen hilsen eller snarveier som tar plass fra ruten; søket er øverst,
// og resten ligger under «Meg». Utkall svares rett på kortet, ruten man kjørte sist
// er valgt (bytt med ett trykk), og dagens oppgaver står under. «Meld» er alltid en rolig knapp nederst.
// Uten brøyting (modulen av, eller en rolle som ikke kjører) er oppgavene hovedhandlingen i stedet.
import type { Schemas } from "@spjelkdrift/api";
import * as Haptics from "expo-haptics";
import { Redirect, router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import * as SecureStore from "expo-secure-store";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { RuteKart } from "../../components/RuteKart";
import { DekningMerke, NettBanner } from "../../components/NettBanner";
import { Ikon } from "../../components/Ikon";
import { PosisjonVarsel } from "../../components/PosisjonVarsel";
import { AktivitetValg } from "../../components/AktivitetValg";
import { Knapp } from "../../components/Knapp";
import { Gruppe, GruppeTittel, IkonFlis, OppgaveRad, Rad } from "../../components/Liste";
import { svarUtkall } from "../../lib/kjerne";
import { hentBygget, lesRunde } from "../../lib/runde";
import { antallVentende, avviste as lesAvviste, glemAvviste, lesNokkel, skrivMellomlager, tomAlt, vedEndring, type Avvist } from "../../lib/lager";
import { erKlar, klarTilStart, useTilgang } from "../../lib/posisjonstilgang";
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
  const { klar, tur, ruter, steder, ventende, tilkoblet, start, oppfrisk } = useTur();
  const { me, org, hent, rolle, modul, kanKjore } = useMeg();
  const harBygg = modul("bygg");
  const [valgtRute, setValgtRute] = useState<string | null>(null);
  const [visRuter, setVisRuter] = useState(false);
  const [starter, setStarter] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);
  const [sok, setSok] = useState("");
  const [sistRute, setSistRute] = useState<string | null>(null);
  const [sistLastet, setSistLastet] = useState(false);
  const forvalgt = useRef(false);
  const [uleste, setUleste] = useState(0);
  const [avviste, setAvviste] = useState<Avvist[]>([]);
  const [utkall, setUtkall] = useState<Schemas["Callout"][]>([]);
  const [svart, setSvart] = useState<string[]>([]);
  // Byggene med utstyr til kontroll: runden som er i gang, og det som skal kontrolleres nå.
  const [kontroller, setKontroller] = useState<{ id: string; navn: string; skalNa: number; kontrollert: number | null }[]>([]);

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

  // Rutene som er tildelt meg (fast sjåfør) kommer først.
  const dineRuter = ruter.filter((r) => {
    const a = tildeling(r);
    return a?.user_id && a.user_id === me?.user.id;
  });

  // Ruten er valgt på forhånd, så det vanlige er ett trykk på «Start tur»: en rute som er tildelt meg
  // (den jeg kjørte sist av dem), ellers ruten jeg kjørte sist.
  useEffect(() => {
    SecureStore.getItemAsync(SIST_RUTE)
      .then((id) => setSistRute(id || null))
      .catch(() => {})
      .finally(() => setSistLastet(true));
  }, []);
  useEffect(() => {
    if (forvalgt.current || !sistLastet || ruter.length === 0 || !me) return;
    forvalgt.current = true;
    const id = (dineRuter.find((r) => r.id === sistRute) ?? dineRuter[0])?.id ?? (ruter.some((r) => r.id === sistRute) ? sistRute : null);
    if (id) setValgtRute((v) => v ?? id);
  }, [sistLastet, ruter, me, sistRute]);

  useEffect(() => {
    if (orgId) void oppfrisk();
  }, [orgId]);

  // Utkall og uleste varsler hentes hver gang fanen vises.
  useFocusEffect(
    useCallback(() => {
      if (!orgId) return;
      // Apper slått av eller på på web skal gjelde neste gang fanen vises.
      hent();
      const header = { "x-org-id": orgId };
      api
        .GET("/api/utkall", { params: { header } })
        .then(({ data }) => setUtkall(data ?? []))
        .catch(() => {});
      api
        .GET("/api/varsler", { params: { header } })
        .then(({ data }) => setUleste(data?.unread ?? 0))
        .catch(() => {});
    }, [orgId, hent]),
  );

  // Første gang en sjåfør åpner appen: forklar posisjonen før telefonen spør, og ikke midt i en utrykning.
  // Bare én gang. Etterpå står varselet på denne skjermen til det er rettet.
  const { tilgang, les: lesTilgangen } = useTilgang();
  const skalKjore = kanKjore && !!me && modul("sesongdrift");
  const forklart = useRef(false);
  useFocusEffect(lesTilgangen);
  useEffect(() => {
    if (forklart.current || !klar || tur || !skalKjore || !tilgang || erKlar(tilgang)) return;
    forklart.current = true;
    void lesNokkel<boolean>(POSISJON_VIST).then(async (vist) => {
      if (vist) return;
      await skrivMellomlager(POSISJON_VIST, true);
      router.push("/posisjon");
    });
  }, [klar, !!tur, skalKjore, tilgang]);

  // Byggene hentes hver gang fanen vises (fra mellomlageret uten dekning).
  useFocusEffect(
    useCallback(() => {
      if (rolle === "leser" || rolle === "kunde") return;
      let aktiv = true;
      const iDag = new Date().toISOString().slice(0, 10);
      void Promise.all(
        steder.slice(0, 20).map(async (s) => {
          const b = await hentBygget(s.id).catch(() => null);
          if (!b || b.total === 0) return null;
          const r = await lesRunde(s.id);
          return {
            id: s.id,
            navn: s.name,
            skalNa: b.units.filter((u) => !u.next_due || u.next_due <= iDag).length,
            kontrollert: r ? Object.keys(r.kontrollert).length : null,
          };
        }),
      ).then((liste) => {
        if (!aktiv) return;
        const med = liste.filter((k) => k !== null);
        med.sort((a, b) => Number(b.kontrollert !== null) - Number(a.kontrollert !== null) || b.skalNa - a.skalNa);
        setKontroller(med);
      });
      return () => {
        aktiv = false;
      };
    }, [steder, rolle]),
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

  const stederIRuten = (rute?.site_ids ?? []).map((id) => steder.find((s) => s.id === id)).filter((s) => s !== undefined);

  async function startTur() {
    if (!(await klarTilStart())) return;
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
    .sort((a, b) => Number(dineRuter.includes(b)) - Number(dineRuter.includes(a)) || Number(b.id === sistRute) - Number(a.id === sistRute));

  const kort = { backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.card };
  const sekundar = [styles.sekundar, { backgroundColor: c.raised, borderRadius: radius.control, minHeight: size.touchTarget + 4 }];
  const visOppgaver = harBygg ? aktiveOppgaver.slice(0, 3) : [];

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={styles.topp}>
        <View style={{ flex: 1 }}>
          {(me?.organizations.length ?? 0) > 1 && (
            <Pressable accessibilityRole="button" onPress={byttBedrift} style={{ minHeight: 48, justifyContent: "center" }}>
              <Text style={{ color: c.muted, fontSize: 15 }}>
                {org?.name ?? " "} · <Text style={{ color: c.link }}>Bytt</Text>
              </Text>
            </Pressable>
          )}
          {tilkoblet && <DekningMerke />}
        </View>
        {kanKjore && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Finn et sted"
            onPress={() => router.push("/steder")}
            style={[styles.bjelle, { width: size.touchTarget, height: size.touchTarget, borderRadius: size.touchTarget / 2, backgroundColor: c.surface }]}
          >
            <Ikon navn="sok" farge={c.text} str={24} />
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uleste > 0 ? `Varsler, ${uleste} nye` : "Varsler"}
          onPress={() => router.push("/varsler")}
          style={[styles.bjelle, { width: size.touchTarget, height: size.touchTarget, borderRadius: size.touchTarget / 2, backgroundColor: c.surface }]}
        >
          <Ikon navn="bjelle" farge={c.text} str={24} />
          {uleste > 0 && (
            <View style={[styles.prikk, { backgroundColor: c.crit }]}>
              <Text style={{ color: c.bg, fontSize: 11, fontWeight: "600" }}>{uleste > 9 ? "9+" : uleste}</Text>
            </View>
          )}
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.innhold}>
        <NettBanner />
        {skalKjore && <PosisjonVarsel tilgang={tilgang} />}

        {ubesvarteUtkall.map((u) => (
          <View key={u.id} style={[styles.kort, kort, { borderColor: c.action }]}>
            <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: "/utkall/[id]", params: { id: u.id } })} style={{ gap: 4 }}>
              <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>
                {u.route_name ? `Utkall: ${u.route_name}` : "Utkall"}
                {u.created_by_name ? ` fra ${u.created_by_name.split(" ")[0]}` : ""}
              </Text>
              <Text style={{ color: c.text, fontSize: 16 }}>{u.message}</Text>
            </Pressable>
            <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
              <Pressable accessibilityRole="button" onPress={() => void svar(u, "ja")} style={[sekundar, { flex: 1 }]}>
                <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>Kommer</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => void svar(u, "nei")} style={[sekundar, { flex: 1 }]}>
                <Text style={{ color: c.muted, fontSize: 17, fontWeight: "600" }}>Kan ikke</Text>
              </Pressable>
            </View>
          </View>
        ))}

        {harBygg && kontroller.length > 0 && (
          <>
            <GruppeTittel>Kontroll av utstyret</GruppeTittel>
            <Gruppe>
              {kontroller.slice(0, 3).map((k) => (
                <Rad
                  key={k.id}
                  ikon={<IkonFlis navn="liste" tone={k.skalNa > 0 && k.kontrollert === null ? "viktig" : undefined} />}
                  tittel={k.navn}
                  under={
                    k.kontrollert !== null
                      ? `Runde i gang · ${k.kontrollert} kontrollert`
                      : k.skalNa > 0
                        ? `${k.skalNa} skal kontrolleres nå`
                        : "Alt er kontrollert"
                  }
                  onPress={() => router.push({ pathname: "/runde/[sted]", params: { sted: k.id } })}
                  tillegg={
                    <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>
                      {k.kontrollert !== null ? "Fortsett" : "Start"}
                    </Text>
                  }
                />
              ))}
            </Gruppe>
          </>
        )}

        {kanKjore && (
          <>
            <Gruppe>
              {rute && !visRuter ? <RuteKart id={rute.id} siteIds={rute.site_ids} veier={rute.roads} steder={steder} /> : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Rute: ${rute?.name ?? "Uten rute"}. Bytt rute`}
                accessibilityState={{ expanded: visRuter }}
                onPress={() => setVisRuter((v) => !v)}
                style={({ pressed }) => [styles.rutekort, { backgroundColor: pressed ? c.raised : "transparent" }]}
              >
                <View style={{ flex: 1, gap: 3 }}>
                  {rute && <Text style={{ color: c.muted, fontSize: 15, fontWeight: "600" }}>{dineRuter.includes(rute) ? "Ruten din" : "Rute"}</Text>}
                  <Text style={[styles.rutenavn, { color: c.text }]} numberOfLines={2}>{rute?.name ?? "Uten rute"}</Text>
                  <Text style={{ color: c.muted, fontSize: 16 }}>
                    {rute
                      ? [antallSteder(rute), rute.estimate?.sites_with_time ? `ca. ${visTid(rute.estimate.minutes)}` : null].filter(Boolean).join(" · ")
                      : "Kjør fritt, eller velg en rute"}
                  </Text>
                  {!!rute && !!tildeling(rute)?.equipment_name && <Text style={{ color: c.muted, fontSize: 16 }}>{tildeling(rute)?.equipment_name}</Text>}
                </View>
                <View style={[styles.bytt, { backgroundColor: c.raised }]}>
                  <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>{visRuter ? "Lukk" : "Bytt"}</Text>
                </View>
              </Pressable>
              {visRuter && ruter.length > 5 && (
                <View style={{ padding: 12 }}>
                  <TextInput
                    value={sok}
                    onChangeText={setSok}
                    placeholder="Søk rute"
                    placeholderTextColor={c.muted}
                    autoCorrect={false}
                    clearButtonMode="while-editing"
                    style={[styles.sok, { color: c.text, borderColor: c.line, backgroundColor: c.bg, borderRadius: radius.control, minHeight: size.touchTarget }]}
                  />
                </View>
              )}
              {visRuter &&
                [null, ...sorterteRuter].map((r) => {
                  const valgt = r ? rute?.id === r.id : !rute;
                  return (
                    <Pressable
                      key={r?.id ?? "uten"}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: valgt }}
                      onPress={() => {
                        setValgtRute(r?.id ?? null);
                        setVisRuter(false);
                      }}
                      style={({ pressed }) => [styles.valg, { minHeight: size.touchTarget + 4, backgroundColor: pressed ? c.raised : "transparent" }]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: c.text, fontSize: 17 }}>{r?.name ?? "Uten rute"}</Text>
                        {r && (
                          <Text style={{ color: c.muted, fontSize: 14 }}>
                            {antallSteder(r)}
                            {ruteMerke(r, dineRuter.includes(r), sistRute)}
                          </Text>
                        )}
                      </View>
                      {valgt && <Ikon navn="hake" farge={c.link} str={22} />}
                    </Pressable>
                  );
                })}
              {/* Rett under ruten, for dette er ruten: stedene i den rekkefølgen de kjøres. */}
              {!visRuter &&
                stederIRuten.map((s, i) => (
                  <Rad
                    key={s.id}
                    ikon={<Text style={[styles.nummer, { color: c.muted }]}>{i + 1}</Text>}
                    tittel={s.name}
                    under={s.last_done_at ? `Sist brøytet ${naar(s.last_done_at)}` : undefined}
                    onPress={() => router.push({ pathname: "/sted/[id]", params: { id: s.id } })}
                  />
                ))}
            </Gruppe>
          </>
        )}

        {visOppgaver.length > 0 && (
          <>
            <GruppeTittel
              lenke={aktiveOppgaver.length > visOppgaver.length ? `Alle ${aktiveOppgaver.length}` : undefined}
              onLenke={() => router.push("/oppgaver")}
            >
              Oppgaver
            </GruppeTittel>
            <Gruppe>
              {visOppgaver.map((o) => (
                <OppgaveRad key={o.id} o={o} />
              ))}
            </Gruppe>
          </>
        )}
        {harBygg && avvikARette > 0 && (
          <>
            <GruppeTittel>Følg opp</GruppeTittel>
            <Gruppe>
              <Rad ikon={<IkonFlis navn="avvik" tone="viktig" />} tittel="Avvik å rette" hoyre={String(avvikARette)} onPress={() => router.push("/apne-avvik")} />
            </Gruppe>
          </>
        )}

        {avviste.length > 0 && (
          <View style={[styles.kort, { backgroundColor: c.critBg, borderColor: c.critBg, borderRadius: radius.card }]}>
            <Text style={{ color: c.crit, fontSize: 16, fontWeight: "600" }}>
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

      {(kanKjore || harBygg) && <View style={[styles.bunn, { borderColor: c.line }]}>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        {kanKjore && <AktivitetValg />}
        {kanKjore ? (
          <Knapp tekst={starter ? "Starter …" : "Start tur"} ikon="spill" onPress={startTur} opptatt={starter} disabled={!klar} />
        ) : (
          <Knapp
            tekst={aktiveOppgaver.length === 0 ? "Oppgaver" : `Oppgaver (${aktiveOppgaver.length} å gjøre)`}
            onPress={() => router.push("/oppgaver")}
          />
        )}
        {rolle !== "leser" && harBygg && (
          <Knapp
            variant="sekundar"
            tekst="Meld"
            ikon="pluss"
            onPress={() => router.push({ pathname: "/avvik", params: { meld: "1", hms: modul("hms") ? "1" : "", ved: modul("vedlikehold") ? "1" : "" } })}
          />
        )}
      </View>}
    </SafeAreaView>
  );
}

const SIST_RUTE = "sd.sist.rute";
const POSISJON_VIST = "posisjon_vist";

const antallSteder = (r: Schemas["Route"]) => (r.site_ids.length === 1 ? "1 sted" : `${r.site_ids.length} steder`);

const styles = StyleSheet.create({
  topp: { flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 20, paddingRight: 16, paddingTop: 8 },
  bjelle: { alignItems: "center", justifyContent: "center" },
  prikk: { position: "absolute", top: -2, right: -2, minWidth: 18, height: 18, borderRadius: 9, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  innhold: { padding: 16, paddingTop: 12, gap: 8 },
  kort: { borderWidth: 1, padding: 16, gap: 4 },
  sok: { borderWidth: 1, paddingHorizontal: 16, fontSize: 17 },
  rutekort: { flexDirection: "row", alignItems: "center", gap: 12, padding: 16 },
  bytt: { borderRadius: 18, height: 36, paddingHorizontal: 16, justifyContent: "center" },
  rutenavn: { fontSize: 24, fontWeight: "700", letterSpacing: -0.5 },
  nummer: { width: 24, fontSize: 17, textAlign: "center", fontVariant: ["tabular-nums"] },
  valg: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 8 },
  merknad: { padding: 12, fontSize: 15 },
  bunn: { padding: 16, paddingBottom: 12, gap: 12 },
  sekundar: { flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center" },
});

/** «i dag kl. 05.12», «i går kl. 22.40» eller «14. des.». */
function naar(iso: string): string {
  const t = new Date(iso);
  const dag = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dager = Math.round((dag(new Date()) - dag(t)) / 86_400_000);
  if (dager > 1) return t.toLocaleDateString("nb-NO", { day: "numeric", month: "short" });
  return `${dager === 1 ? "i går" : "i dag"} kl. ${t.toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" }).replace(":", ".")}`;
}

/** «· din rute · Volvo L60» eller «· sist kjørt», til linjen under rutenavnet. */
function ruteMerke(r: Schemas["Route"], din: boolean, sistRute: string | null): string {
  const maskin = tildeling(r)?.equipment_name;
  const tid = r.estimate?.sites_with_time ? ` · ca. ${visTid(r.estimate.minutes)}` : "";
  if (din) return `${tid} · din rute${maskin ? ` · ${maskin}` : ""}`;
  if (r.id === sistRute) return `${tid} · sist kjørt`;
  const navn = tildeling(r)?.user_name;
  return `${tid}${navn ? ` · ${navn}` : ""}`;
}

const visTid = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} t${m % 60 ? ` ${m % 60} min` : ""}`);

/** Hvem som kjører i natt: byttet for i dag hvis det finnes, ellers den faste (og for ruter i gammelt mellomlager). */
function tildeling(r: Schemas["Route"]) {
  return r.assignment_for_date ?? r.assignment;
}
