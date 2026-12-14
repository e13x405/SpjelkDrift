// Én oppgave: hva som skal gjøres, sjekklisten, bilder og «Ferdig». Svarene lagres på telefonen mens man
// fyller ut, så ingenting forsvinner om appen lukkes. «Ferdig» legges i køen og sendes når det er dekning.
import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Bilder } from "../../components/Bilder";
import { Dokumenter } from "../../components/Dokumenter";
import { Ikon } from "../../components/Ikon";
import { Kommentarer } from "../../components/Kommentarer";
import { fullforOppgave, lagreUtkast, lesUtkast, startOppgave, type Svar, type Utkast } from "../../lib/kjerne";
import { apnePdf } from "../../lib/pdf";
import { synkNa } from "../../lib/synk";
import { useTheme } from "../../lib/theme";
import { frist, useOppgaver } from "../../lib/useOppgaver";

export default function OppgaveSkjerm() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c, radius, size } = useTheme();
  const { oppgaver } = useOppgaver();
  const oppgave = oppgaver.find((o) => o.id === id);
  const [utkast, setUtkast] = useState<Utkast | null>(null);
  const [feil, setFeil] = useState<string | null>(null);
  const [henterRapport, setHenterRapport] = useState(false);
  const [starter, setStarter] = useState(false);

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
    router.back();
  }

  const f = frist(oppgave.due_date);
  const valg = (aktiv: boolean, farge: string, bg: string) => [
    styles.valg,
    { borderRadius: radius.control, minHeight: size.touchTarget, borderColor: aktiv ? farge : c.line, backgroundColor: aktiv ? bg : c.surface },
  ];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
          <Text style={{ color: c.link, fontSize: 17 }}>Tilbake</Text>
        </Pressable>
        <Text style={[styles.tittel, { color: c.text }]}>{oppgave.title}</Text>
        {!![oppgave.site_name, oppgave.object_name].filter(Boolean).length && (
          <Text style={{ color: c.muted, fontSize: 16 }}>{[oppgave.site_name, oppgave.object_name].filter(Boolean).join(" · ")}</Text>
        )}
        {f && <Text style={{ color: f.over ? c.crit : c.muted, fontSize: 15 }}>Frist: {f.tekst}</Text>}
        {!!oppgave.description && <Text style={{ color: c.text, fontSize: 16, marginTop: 8 }}>{oppgave.description}</Text>}
        {!!oppgave.site_id && <Dokumenter stedId={oppgave.site_id} />}
        <Kommentarer oppgaveId={oppgave.id} kanSkrive />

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
              <View style={{ gap: 16, marginTop: 16 }}>
                <Text style={[styles.overskrift, { color: c.muted }]}>Sjekkliste</Text>
                {oppgave.checklist.map((p) => {
                  const s = svarFor(p.id);
                  return (
                    <View key={p.id} style={{ gap: 8 }}>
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
                            <TextInput
                              value={s.note ?? ""}
                              onChangeText={(t) => settSvar(p.id, { note: t })}
                              placeholder="Hva er feil?"
                              placeholderTextColor={c.muted}
                              style={[styles.felt, { color: c.text, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget }]}
                            />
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

            <View style={{ gap: 8, marginTop: 20 }}>
              <Text style={[styles.overskrift, { color: c.muted }]}>Bilder</Text>
              <Bilder bilder={utkast.bilder} endre={(bilder) => endre({ ...utkast, bilder })} />
            </View>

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
      </ScrollView>

      {!ferdig && (
        <View style={[styles.bunn, { borderColor: c.line }]}>
          {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control, marginTop: 0 }]}>{feil}</Text>}
          {apen ? (
            <Pressable
              accessibilityRole="button"
              onPress={start}
              disabled={starter}
              style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton + 4, opacity: starter ? 0.5 : 1 }]}
            >
              <Text style={[styles.knappTekst, { color: c.onAction }]}>Start</Text>
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={fullfor}
              style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton + 4 }]}
            >
              <Ikon navn="hake" farge={c.onAction} str={22} />
              <Text style={[styles.knappTekst, { color: c.onAction }]}>Ferdig</Text>
            </Pressable>
          )}
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 4 },
  tittel: { fontSize: 26, fontWeight: "700" },
  rapport: { borderWidth: 1, paddingHorizontal: 14, justifyContent: "center", marginTop: 12 },
  overskrift: { fontSize: 12, fontWeight: "700", letterSpacing: 0.7, textTransform: "uppercase" },
  valg: { flex: 1, borderWidth: 1, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center" },
  felt: { borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, fontSize: 17 },
  merknad: { padding: 12, fontSize: 15, marginTop: 12 },
  bunn: { padding: 16, paddingBottom: 8, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  knapp: { flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" },
  knappTekst: { fontSize: 19, fontWeight: "700" },
});
