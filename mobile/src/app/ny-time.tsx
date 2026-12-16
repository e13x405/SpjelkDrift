// Før timer for hånd: arbeid som ikke var en oppgave eller tur. Dag, fra–til, hva og eventuelt sted.
// Lagres på telefonen og sendes når det er dekning, som avvik og øvelser. Forvalg: til = nå (rundet ned til
// kvarteret), fra = det du skrev sist, og stedet du står på.
import * as Haptics from "expo-haptics";
import type { Schemas } from "@spjelkdrift/api";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { huskSist, naermesteSted, naKvarter, sist } from "../lib/forvalg";
import { forTime, lonnsarter } from "../lib/kjerne";
import * as lager from "../lib/lager";
import { sesongdrift } from "../lib/sesongdrift";
import { synkNa } from "../lib/synk";
import { useTheme } from "../lib/theme";

type Sted = Awaited<ReturnType<typeof sesongdrift.steder>>[number];
type Sist = { fra: string };

/** «3.11.2026» eller «3.11» (i år) til en dato i lokal tid. */
function lesDato(t: string): Date | null {
  const m = t.trim().match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?$/);
  if (!m) return null;
  const d = new Date(Number(m[3] ?? new Date().getFullYear()), Number(m[2]) - 1, Number(m[1]));
  return d.getDate() === Number(m[1]) ? d : null;
}

/** «7», «730», «7:30» eller «7.30» til [time, minutt]. */
function lesKlokke(t: string): [number, number] | null {
  const m = t.trim().match(/^(\d{1,2})(?:[:.]?(\d{2}))?$/);
  if (!m) return null;
  const [h, min] = [Number(m[1]), Number(m[2] ?? 0)];
  return h < 24 && min < 60 ? [h, min] : null;
}

export default function NyTime() {
  const { c, radius, size } = useTheme();
  const [steder, setSteder] = useState<Sted[]>([]);
  const [sok, setSok] = useState("");
  const [sted, setSted] = useState<string | null>(null);
  const [stedForvalgt, setStedForvalgt] = useState(false);
  const [dag, setDag] = useState<"idag" | "igar" | "annen">("idag");
  const [annenDato, setAnnenDato] = useState("");
  const [fra, setFra] = useState("");
  // De fleste fører timene når de er ferdige, så «til» er nå.
  const [til, setTil] = useState(() => naKvarter());
  const [notat, setNotat] = useState("");
  const [sender, setSender] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);
  const [arter, setArter] = useState<Schemas["WageType"][]>([]);
  const [lonnsart, setLonnsart] = useState<string | null>(null);

  // Lønnsarter vises bare når bedriften har lagt dem inn. Uten valg = ordinær tid.
  useEffect(() => {
    void lonnsarter().then(setArter);
  }, []);

  useEffect(() => {
    void (async () => {
      // Uten dekning: siste kjente steder fra telefonen.
      const alle = await sesongdrift.steder().catch(async () => (await lager.lesMellomlager()).steder);
      setSteder(alle);
      const her = await naermesteSted(alle);
      if (her) {
        setSted((s) => s ?? her.id);
        setStedForvalgt(true);
      }
    })();
    void sist<Sist>("ny_time").then((s) => s.fra && setFra((f) => f || s.fra!));
  }, []);

  async function lagre() {
    const dato = dag === "annen" ? lesDato(annenDato) : new Date();
    if (!dato) return setFeil("Skriv datoen som 3.11 eller 3.11.2026");
    if (dag === "igar") dato.setDate(dato.getDate() - 1);
    const f = lesKlokke(fra);
    const t = lesKlokke(til);
    if (!f || !t) return setFeil("Skriv klokkeslett som 7:30 eller 0730");
    const start = new Date(dato);
    start.setHours(f[0], f[1], 0, 0);
    const slutt = new Date(dato);
    slutt.setHours(t[0], t[1], 0, 0);
    // Over midnatt: til-tiden er neste dag.
    if (slutt <= start) slutt.setDate(slutt.getDate() + 1);
    if (slutt.getTime() > Date.now() + 60 * 60 * 1000) return setFeil("Timer kan ikke føres fram i tid");
    if (!notat.trim() && !sted) return setFeil("Skriv hva du gjorde eller velg et sted");
    setSender(true);
    setFeil(null);
    await huskSist<Sist>("ny_time", { fra: fra.trim() });
    await forTime({ start: start.toISOString(), end: slutt.toISOString(), site_id: sted, note: notat.trim() || null, wage_type_code: lonnsart });
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    void synkNa();
    router.back();
  }

  const felt = [styles.felt, { color: c.text, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget }];
  const valg = (valgt: boolean) => [
    styles.valg,
    { borderRadius: radius.control, minHeight: size.touchTarget, borderColor: valgt ? c.action : c.line, backgroundColor: valgt ? c.accentBg : c.surface },
  ];
  const synlige = sok.trim() ? steder.filter((s) => s.name.toLowerCase().includes(sok.trim().toLowerCase())).slice(0, 8) : [];
  const valgtSted = steder.find((s) => s.id === sted);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
          <Text style={{ color: c.link, fontSize: 17 }}>Avbryt</Text>
        </Pressable>
        <Text style={[styles.tittel, { color: c.text }]}>Før timer</Text>

        <Text style={[styles.overskrift, { color: c.muted }]}>Når</Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {(
            [
              ["idag", "I dag"],
              ["igar", "I går"],
              ["annen", "Annen dag"],
            ] as const
          ).map(([v, tekst]) => (
            <Pressable key={v} accessibilityRole="radio" accessibilityState={{ selected: dag === v }} onPress={() => setDag(v)} style={valg(dag === v)}>
              <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{tekst}</Text>
            </Pressable>
          ))}
        </View>
        {dag === "annen" && (
          <TextInput value={annenDato} onChangeText={setAnnenDato} placeholder="Dato, f.eks. 3.11" placeholderTextColor={c.muted} keyboardType="numbers-and-punctuation" style={felt} />
        )}
        <View style={{ flexDirection: "row", gap: 8 }}>
          <TextInput value={fra} onChangeText={setFra} placeholder="Fra, f.eks. 7:30" placeholderTextColor={c.muted} keyboardType="numbers-and-punctuation" style={[felt, { flex: 1 }]} />
          <TextInput value={til} onChangeText={setTil} placeholder="Til, f.eks. 15" placeholderTextColor={c.muted} keyboardType="numbers-and-punctuation" style={[felt, { flex: 1 }]} />
        </View>

        <Text style={[styles.overskrift, { color: c.muted }]}>Hva</Text>
        <TextInput value={notat} onChangeText={setNotat} placeholder="Hva gjorde du?" placeholderTextColor={c.muted} multiline style={[felt, { minHeight: 72 }]} />

        {arter.length > 0 && (
          <>
            <Text style={[styles.overskrift, { color: c.muted }]}>Lønnsart</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {[{ code: null, name: "Ordinær" }, ...arter.filter((a) => a.kind !== "normal")].map((a) => (
                <Pressable
                  key={a.code ?? "ordinaer"}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: lonnsart === a.code }}
                  onPress={() => setLonnsart(a.code)}
                  style={[valg(lonnsart === a.code), { flex: 0, paddingHorizontal: 16 }]}
                >
                  <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{a.name}</Text>
                </Pressable>
              ))}
            </View>
          </>
        )}

        <Text style={[styles.overskrift, { color: c.muted }]}>Sted (valgfritt)</Text>
        {valgtSted ? (
          <Pressable accessibilityRole="button" onPress={() => setSted(null)} style={[valg(true), { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 14 }]}>
            <View style={{ flexShrink: 1, paddingVertical: 6 }}>
              <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>{valgtSted.name}</Text>
              {stedForvalgt && <Text style={{ color: c.muted, fontSize: 14 }}>Du står her</Text>}
            </View>
            <Text style={{ color: c.link, fontSize: 15 }}>Fjern</Text>
          </Pressable>
        ) : (
          <TextInput value={sok} onChangeText={setSok} placeholder="Søk sted" placeholderTextColor={c.muted} style={felt} />
        )}
        {!valgtSted &&
          synlige.map((s) => (
            <Pressable
              key={s.id}
              accessibilityRole="button"
              onPress={() => {
                setSted(s.id);
                setStedForvalgt(false);
                setSok("");
              }}
              style={[valg(false), { alignItems: "flex-start", paddingHorizontal: 14 }]}
            >
              <Text style={{ color: c.text, fontSize: 17 }}>{s.name}</Text>
            </Pressable>
          ))}
      </ScrollView>

      <View style={[styles.bunn, { borderColor: c.line }]}>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        <Pressable
          accessibilityRole="button"
          onPress={lagre}
          disabled={sender}
          style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton + 4, opacity: sender ? 0.5 : 1 }]}
        >
          <Text style={[styles.knappTekst, { color: c.onAction }]}>{sender ? "Lagrer …" : "Lagre timene"}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 10 },
  tittel: { fontSize: 24, fontWeight: "600", letterSpacing: -0.3 },
  overskrift: { fontSize: 14, fontWeight: "500", marginTop: 8 },
  felt: { borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, fontSize: 17 },
  valg: { flex: 1, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  merknad: { padding: 12, fontSize: 15 },
  bunn: { padding: 16, paddingBottom: 8, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  knapp: { flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" },
  knappTekst: { fontSize: 19, fontWeight: "600" },
});
