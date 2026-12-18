// Én oppgave: hva som skal gjøres, sjekklisten, bilder og «Ferdig». Svarene lagres på telefonen mens man
// fyller ut, så ingenting forsvinner om appen lukkes. «Ferdig» legges i køen og sendes når det er dekning.
// «Avvik» på et punkt åpner notat og bilde der og da, og viser «Blir avvik», så ingenting overrasker ved
// «Ferdig». «Fikset på stedet» lagrer avviket som lukket. «Resten er OK» svarer OK på det som står igjen.
import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Bilder, BildeRad, useHent } from "../../components/Bilder";
import { NettBanner } from "../../components/NettBanner";
import { meldLagret } from "../../lib/melding";
import { useTur } from "../../lib/tur";
import { AvvikDetaljer } from "../../components/AvvikDetaljer";
import { Dokumenter } from "../../components/Dokumenter";
import { Ikon } from "../../components/Ikon";
import { Kommentarer } from "../../components/Kommentarer";
import { fullforOppgave, lagreUtkast, lesUtkast, startOppgave, type Svar, type Utkast } from "../../lib/kjerne";
import { apnePdf } from "../../lib/pdf";
import { synkNa } from "../../lib/synk";
import { useTheme } from "../../lib/theme";
import { frist, useOppgaver } from "../../lib/useOppgaver";
import { Tilbake } from "../../components/Tilbake";
import { Knapp } from "../../components/Knapp";
import { Gruppe, IkonFlis, Rad } from "../../components/Liste";

/** Lite merke under tittelen: status og frist. */
function Merke({ tekst, tone }: { tekst: string; tone: "ok" | "aktiv" | "viktig" | "rolig" }) {
  const { c } = useTheme();
  const [bg, fg] = tone === "ok" ? [c.okBg, c.ok] : tone === "aktiv" ? [c.accentBg, c.link] : tone === "viktig" ? [c.critBg, c.crit] : [c.raised, c.muted];
  return <Text style={[styles.merke, { backgroundColor: bg, color: fg }]}>{tekst}</Text>;
}

export default function OppgaveSkjerm() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c, radius, size } = useTheme();
  const { oppgaver } = useOppgaver();
  const oppgave = oppgaver.find((o) => o.id === id);
  const [utkast, setUtkast] = useState<Utkast | null>(null);
  const [feil, setFeil] = useState<string | null>(null);
  const [henterRapport, setHenterRapport] = useState(false);
  const [starter, setStarter] = useState(false);
  const { tilkoblet } = useTur();

  useEffect(() => {
    if (id) void lesUtkast(id).then(setUtkast);
  }, [id]);

  if (!oppgave || !utkast) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg, padding: 24 }}>
        <Text style={{ color: c.muted, fontSize: 16 }}>{oppgave === undefined && utkast ? "Fant ikke oppgaven." : " "}</Text>
      </SafeAreaView>
    );
  }

  const ferdig = oppgave.status === "utfort";
  const apen = oppgave.status === "apen";

  // Start er et eget trykk, så det å se på en oppgave ikke starter tidtakingen eller tar den fra andre.
  async function start() {
    setStarter(true);
    await startOppgave(oppgave!.id);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    void synkNa();
    setStarter(false);
  }
  const endre = (u: Utkast) => {
    setUtkast(u);
    void lagreUtkast(oppgave.id, u);
  };
  const svarFor = (itemId: string) => utkast.svar.find((s) => s.item_id === itemId);
  const settSvar = (itemId: string, del: Partial<Svar>) => {
    const gammelt = svarFor(itemId) ?? { item_id: itemId };
    endre({ ...utkast, svar: [...utkast.svar.filter((s) => s.item_id !== itemId), { ...gammelt, ...del }] });
  };

  const ubesvart = oppgave.checklist.filter((p) => p.kind === "sjekk" && svarFor(p.id)?.ok == null);
  const antallAvvik = oppgave.checklist.filter((p) => svarFor(p.id)?.ok === false).length;
  /** Svarer OK på alle sjekkpunkter som ikke er besvart, med ett trykk. */
  function restenOk() {
    const nye = ubesvart.map((p) => ({ ...(svarFor(p.id) ?? { item_id: p.id }), ok: true }));
    const ider = new Set(nye.map((n) => n.item_id));
    endre({ ...utkast!, svar: [...utkast!.svar.filter((x) => !ider.has(x.item_id)), ...nye] });
    void Haptics.selectionAsync();
  }
  const punktBilder = (itemId: string) => utkast.punktBilder?.[itemId] ?? [];
  const settPunktBilder = (itemId: string, b: string[]) => endre({ ...utkast, punktBilder: { ...utkast.punktBilder, [itemId]: b } });

  async function fullfor() {
    const mangler = oppgave!.checklist.find((p) => p.kind === "sjekk" && svarFor(p.id)?.ok == null);
    if (mangler) {
      setFeil(`Svar OK eller avvik på «${mangler.text}»`);
      return;
    }
    setFeil(null);
    await fullforOppgave(oppgave!.id, utkast!);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    void synkNa();
    meldLagret(`Ferdig: ${oppgave!.title}`, tilkoblet);
    router.back();
  }

  const f = frist(oppgave.due_date);
  const valg = (aktiv: boolean, farge: string, bg: string) => [
    styles.valg,
    { borderRadius: radius.control, minHeight: size.touchTarget, borderColor: aktiv ? farge : c.line, backgroundColor: aktiv ? bg : c.bg },
  ];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold} keyboardShouldPersistTaps="handled">
        <Tilbake />
        <NettBanner />
        <Text style={[styles.tittel, { color: c.text }]}>{oppgave.title}</Text>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
          <Merke tekst={ferdig ? "Utført" : apen ? "Ikke startet" : "Pågår"} tone={ferdig ? "ok" : apen ? "rolig" : "aktiv"} />
          {f && !ferdig && <Merke tekst={f.over ? f.tekst : `Frist ${f.tekst.toLocaleLowerCase("nb")}`} tone={f.over ? "viktig" : "rolig"} />}
        </View>

        {!![oppgave.site_name, oppgave.object_name].filter(Boolean).length && (
          <View style={{ marginTop: 12 }}>
            <Gruppe>
              {!!oppgave.site_name && (
                <Rad
                  ikon={<IkonFlis navn="sted" />}
                  tittel={oppgave.site_name}
                  under={oppgave.object_name ?? undefined}
                  onPress={oppgave.site_id ? () => router.push({ pathname: "/sted/[id]", params: { id: oppgave.site_id! } }) : undefined}
                />
              )}
              {!oppgave.site_name && !!oppgave.object_name && <Rad ikon={<IkonFlis navn="qr" />} tittel={oppgave.object_name} />}
            </Gruppe>
          </View>
        )}
        {!!oppgave.description && <Text style={[styles.beskrivelse, { color: c.text }]}>{oppgave.description}</Text>}

        {ferdig ? (
          <Text style={[styles.merknad, { color: c.ok, backgroundColor: c.okBg, borderRadius: radius.control }]}>
            Utført{oppgave.completed_by_name ? ` av ${oppgave.completed_by_name}` : ""}.
          </Text>
        ) : null}
        {ferdig && (
          <Pressable
            accessibilityRole="button"
            disabled={henterRapport}
            onPress={async () => {
              setHenterRapport(true);
              try {
                await apnePdf(`/api/oppgaver/${oppgave.id}/rapport`, `arbeidsrapport-${oppgave.id.slice(0, 8)}.pdf`);
              } catch {
                Alert.alert("Kunne ikke hente rapporten", "Sjekk dekningen og prøv igjen.");
              } finally {
                setHenterRapport(false);
              }
            }}
            style={[styles.rapport, { borderColor: c.line, borderRadius: radius.control, minHeight: size.touchTarget }]}
          >
            <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>
              {henterRapport ? "Henter rapport …" : "Arbeidsrapport (PDF) – vis eller del"}
            </Text>
          </Pressable>
        )}
        {ferdig ? null : (
          <>
            {oppgave.checklist.length > 0 && (
              <View style={{ gap: 10, marginTop: 20 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                  <Text style={[styles.overskrift, { color: c.muted }]}>Sjekkliste</Text>
                  <Text style={[styles.overskrift, { color: c.muted }]}>
                    {oppgave.checklist.filter((p) => { const sv = svarFor(p.id); return sv?.ok != null || !!sv?.value; }).length} av {oppgave.checklist.length}
                  </Text>
                </View>
                {oppgave.checklist.map((p) => {
                  const s = svarFor(p.id);
                  return (
                    <View key={p.id} style={[styles.punkt, { backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.card }]}>
                      <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>{p.text}</Text>
                      {p.kind === "sjekk" ? (
                        <>
                          <View style={{ flexDirection: "row", gap: 8 }}>
                            <Pressable accessibilityRole="radio" accessibilityState={{ selected: s?.ok === true }} onPress={() => settSvar(p.id, { ok: true })} style={valg(s?.ok === true, c.ok, c.okBg)}>
                              <Ikon navn="hake" farge={s?.ok === true ? c.ok : c.muted} str={20} />
                              <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>OK</Text>
                            </Pressable>
                            <Pressable accessibilityRole="radio" accessibilityState={{ selected: s?.ok === false }} onPress={() => settSvar(p.id, { ok: false })} style={valg(s?.ok === false, c.crit, c.critBg)}>
                              <Ikon navn="avvik" farge={s?.ok === false ? c.crit : c.muted} str={20} />
                              <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>Avvik</Text>
                            </Pressable>
                          </View>
                          {s?.ok === false && (
                            <View style={[styles.avvik, { backgroundColor: c.critBg, borderRadius: radius.control }]}>
                              <Text style={{ color: c.crit, fontSize: 14, fontWeight: "600" }}>
                                {s.fixed ? "Blir avvik, fikset på stedet" : "Blir avvik"}
                              </Text>
                              <AvvikDetaljer
                                notat={s.note ?? ""}
                                settNotat={(t) => settSvar(p.id, { note: t })}
                                bilder={punktBilder(p.id)}
                                settBilder={(b) => settPunktBilder(p.id, b)}
                                fikset={!!s.fixed}
                                settFikset={(f) => settSvar(p.id, { fixed: f })}
                              />
                            </View>
                          )}
                        </>
                      ) : (
                        <TextInput
                          value={s?.value ?? ""}
                          onChangeText={(t) => settSvar(p.id, { value: t })}
                          keyboardType={p.kind === "tall" ? "decimal-pad" : "default"}
                          placeholder={p.kind === "tall" ? "Tall" : "Skriv her"}
                          placeholderTextColor={c.muted}
                          style={[styles.felt, { color: c.text, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget }]}
                        />
                      )}
                    </View>
                  );
                })}
              </View>
            )}

            {oppgave.checklist.length > 0 && (
              <View style={{ gap: 8, marginTop: 20 }}>
                <Text style={[styles.overskrift, { color: c.muted }]}>Bilder</Text>
                <Bilder bilder={utkast.bilder} endre={(bilder) => endre({ ...utkast, bilder })} />
              </View>
            )}

            <View style={{ gap: 8, marginTop: 20 }}>
              <Text style={[styles.overskrift, { color: c.muted }]}>Notat</Text>
              <TextInput
                value={utkast.notat}
                onChangeText={(notat) => endre({ ...utkast, notat })}
                placeholder="Valgfritt"
                placeholderTextColor={c.muted}
                multiline
                style={[styles.felt, { color: c.text, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: 88 }]}
              />
            </View>

            <Pressable
              accessibilityRole="button"
              onPress={() => router.push({ pathname: "/avvik", params: { oppgave: oppgave.id } })}
              style={{ minHeight: size.touchTarget, justifyContent: "center", marginTop: 8 }}
            >
              <Text style={{ color: c.link, fontSize: 16 }}>Meld et annet avvik her</Text>
            </Pressable>
          </>
        )}
        {!!oppgave.site_id && <Dokumenter stedId={oppgave.site_id} />}
        <View style={{ marginTop: 12 }}>
          <Kommentarer oppgaveId={oppgave.id} kanSkrive />
        </View>
      </ScrollView>

      {!ferdig && (
        <Bunn
          feil={feil}
          apen={apen}
          utkast={utkast}
          harSjekkliste={oppgave.checklist.length > 0}
          ubesvart={ubesvart.length}
          antallAvvik={antallAvvik}
          starter={starter}
          start={start}
          restenOk={restenOk}
          fullfor={fullfor}
          endreBilder={(bilder) => endre({ ...utkast, bilder })}
        />
      )}
    </SafeAreaView>
  );
}

/** Bunnen på skjermen. Én hovedhandling om gangen: «Ta bilde» på en oppgave uten sjekkliste, så «Ferdig».
 * En oppgave med bilde tar da to trykk. «Start oppgave» trengs bare når man vil starte før man har gjort noe. */
function Bunn(p: {
  feil: string | null;
  apen: boolean;
  utkast: Utkast;
  harSjekkliste: boolean;
  ubesvart: number;
  antallAvvik: number;
  starter: boolean;
  start: () => void;
  restenOk: () => void;
  fullfor: () => void;
  endreBilder: (b: string[]) => void;
}) {
  const { c, radius, size } = useTheme();
  const hent = useHent(p.utkast.bilder, p.endreBilder);
  const harBilde = p.utkast.bilder.length > 0;
  const harGjortNoe = harBilde || p.utkast.svar.length > 0;
  const bildeForst = !p.harSjekkliste && !harBilde;
  const startForst = p.apen && p.harSjekkliste && !harGjortNoe;
  return (
    <View style={[styles.bunn, { borderColor: c.line }]}>
      {p.feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control, marginTop: 0 }]}>{p.feil}</Text>}
      {!p.harSjekkliste && harBilde && (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <BildeRad bilder={p.utkast.bilder} endre={p.endreBilder} />
          <Pressable
            accessibilityRole="button"
            onPress={() => void hent(true)}
            onLongPress={() => void hent(false)}
            style={{ minHeight: size.touchTarget, justifyContent: "center", paddingHorizontal: 8 }}
          >
            <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>Ta et bilde til</Text>
          </Pressable>
        </View>
      )}
      {startForst ? (
        <Knapp tekst="Start oppgave" ikon="spill" onPress={p.start} opptatt={p.starter} />
      ) : bildeForst ? (
        <>
          <Knapp tekst="Ta bilde" ikon="kamera" onPress={() => void hent(true)} />
          <Pressable
            accessibilityRole="button"
            onPress={p.fullfor}
            style={{ minHeight: size.touchTarget, alignItems: "center", justifyContent: "center" }}
          >
            <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>Ferdig uten bilde</Text>
          </Pressable>
        </>
      ) : (
        <>
          {p.ubesvart > 0 && (
            <Pressable
              accessibilityRole="button"
              onPress={p.restenOk}
              style={[styles.resten, { borderColor: c.line, borderRadius: radius.control, minHeight: size.touchTarget }]}
            >
              <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>Resten er OK ({p.ubesvart})</Text>
            </Pressable>
          )}
          <Knapp tekst={p.antallAvvik === 0 ? "Ferdig" : `Ferdig · ${p.antallAvvik} avvik`} ikon="hake" onPress={p.fullfor} />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 4 },
  tittel: { fontSize: 24, fontWeight: "600", letterSpacing: -0.4 },
  punkt: { borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 10 },
  beskrivelse: { fontSize: 17, lineHeight: 24, marginTop: 16 },
  merke: { fontSize: 13, fontWeight: "600", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, overflow: "hidden" },
  rapport: { borderWidth: 1, paddingHorizontal: 14, justifyContent: "center", marginTop: 12 },
  overskrift: { fontSize: 14, fontWeight: "500" },
  avvik: { padding: 12, gap: 10 },
  resten: { borderWidth: 1, alignItems: "center", justifyContent: "center" },
  valg: { flex: 1, borderWidth: 1, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center" },
  felt: { borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, fontSize: 17 },
  merknad: { padding: 12, fontSize: 15, marginTop: 12 },
  bunn: { padding: 16, paddingBottom: 8, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  knapp: { flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" },
  knappTekst: { fontSize: 19, fontWeight: "600" },
});
