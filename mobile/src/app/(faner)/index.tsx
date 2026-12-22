// Fanen «Nå»: ruten med kart, og én stor knapp. Ingen hilsen eller snarveier som tar plass fra ruten; søket er øverst,
// og resten ligger under «Meg». Utkall svares rett på kortet, ruten man kjørte sist
// er valgt (bytt med ett trykk), og dagens oppgaver står under. «Meld» er alltid en rolig knapp nederst.
// Uten brøyting (modulen av, eller en rolle som ikke kjører) er oppgavene hovedhandlingen i stedet.
import { Redirect, router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { RuteKart } from "../../components/RuteKart";
import { DekningMerke, NettBanner } from "../../components/NettBanner";
import { Avviste } from "../../components/Avviste";
import { Ikon } from "../../components/Ikon";
import { PosisjonVarsel } from "../../components/PosisjonVarsel";
import { AktivitetValg } from "../../components/AktivitetValg";
import { Kartskjerm } from "../../components/Kartskjerm";
import { Knapp } from "../../components/Knapp";
import { Gruppe, GruppeTittel, IkonFlis, OppgaveRad, Rad } from "../../components/Liste";
import { hentBygget, lesRunde } from "../../lib/runde";
import { useTheme } from "../../lib/theme";
import { useTur } from "../../lib/tur";
import { useAvvik } from "../../lib/useAvvik";
import { useByttBedrift } from "../../lib/useByttBedrift";
import { useMeg } from "../../lib/useMeg";
import { useOppgaver } from "../../lib/useOppgaver";
import { antallSteder, naar, omRuten, ruteMerke, tildeling, useStart } from "../../lib/useStart";

/** Med bare Brøyting er kartet hele appen: før, under og etter turen. */
export default function Forside() {
  const { ettKart } = useMeg();
  return ettKart ? <Kartskjerm /> : <Na />;
}

function Na() {
  const { c, radius, size } = useTheme();
  const { klar, tur, steder, ventende, tilkoblet } = useTur();
  const { org, rolle, modul, kanKjore } = useMeg();
  const { rute, setValgtRute, dineRuter, sorterteRuter, sistRute, startTur, starter, feil, uleste, ubesvarteUtkall, svar, tilgang, skalKjore } = useStart();
  const byttBedrift = useByttBedrift();
  const harBygg = modul("bygg");
  const [visRuter, setVisRuter] = useState(false);
  const [sok, setSok] = useState("");
  // Byggene med utstyr til kontroll: runden som er i gang, og det som skal kontrolleres nå.
  const [kontroller, setKontroller] = useState<{ id: string; navn: string; skalNa: number; kontrollert: number | null }[]>([]);

  const { oppgaver } = useOppgaver();
  const aktiveOppgaver = oppgaver.filter((o) => o.status === "apen" || o.status === "pagar");
  const { avvik } = useAvvik();
  const avvikARette = avvik.filter((a) => a.can_close).length;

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

  async function start() {
    if (await startTur()) router.replace("/tur");
  }

  const ord = sok.toLocaleLowerCase("nb").split(/\s+/).filter(Boolean);
  const synligeRuter = sorterteRuter.filter((r) => ord.every((o) => r.name.toLocaleLowerCase("nb").includes(o)));
  const stederIRuten = (rute?.site_ids ?? []).map((id) => steder.find((s) => s.id === id)).filter((s) => s !== undefined);

  const kort = { backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.card };
  const sekundar = [styles.sekundar, { backgroundColor: c.raised, borderRadius: radius.control, minHeight: size.touchTarget + 4 }];
  const visOppgaver = harBygg ? aktiveOppgaver.slice(0, 3) : [];

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={styles.topp}>
        <View style={{ flex: 1 }}>
          {byttBedrift && (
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
                    {rute ? omRuten(rute) : "Kjør fritt, eller velg en rute"}
                  </Text>
                  {!!rute && !!tildeling(rute)?.equipment_name && <Text style={{ color: c.muted, fontSize: 16 }}>{tildeling(rute)?.equipment_name}</Text>}
                </View>
                <View style={[styles.bytt, { backgroundColor: c.raised }]}>
                  <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>{visRuter ? "Lukk" : "Bytt"}</Text>
                </View>
              </Pressable>
              {visRuter && sorterteRuter.length > 5 && (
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
                [null, ...synligeRuter].map((r) => {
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

        <Avviste />
        {ventende > 0 && <Text style={{ color: c.muted, fontSize: 15 }}>{ventende} punkter fra forrige tur venter på å bli sendt.</Text>}
      </ScrollView>

      {(kanKjore || harBygg) && <View style={[styles.bunn, { borderColor: c.line }]}>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        {kanKjore && <AktivitetValg />}
        {kanKjore ? (
          <Knapp tekst={starter ? "Starter …" : "Start tur"} ikon="spill" onPress={() => void start()} opptatt={starter} disabled={!klar} />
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
