// Før en brannøvelse rett etter at den er holdt: bygg, type, når, hvor mange og hva som ikke fungerte.
// Sendes med en gang. Uten dekning står skjemaet igjen, så man kan prøve på nytt.
import type { Schemas } from "@spjelkdrift/api";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { hent, sesongdrift } from "../lib/sesongdrift";
import { api } from "../lib/session";
import { useTheme } from "../lib/theme";

type Type = Schemas["DrillKind"];
type Sted = Awaited<ReturnType<typeof sesongdrift.steder>>[number];

const TYPER: { verdi: Type; tekst: string }[] = [
  { verdi: "evakuering", tekst: "Evakuering" },
  { verdi: "slukking", tekst: "Slukking" },
  { verdi: "varsling", tekst: "Varsling" },
  { verdi: "gjennomgang", tekst: "Gjennomgang" },
];

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** «3.11.2026» eller «3.11» (i år) til YYYY-MM-DD. */
function lesDato(t: string): string | null {
  const m = t.trim().match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?$/);
  if (!m) return null;
  const d = new Date(Number(m[3] ?? new Date().getFullYear()), Number(m[2]) - 1, Number(m[1]));
  return d.getDate() === Number(m[1]) ? iso(d) : null;
}

export default function NyOvelse() {
  const { c, radius, size } = useTheme();
  const [steder, setSteder] = useState<Sted[] | null>(null);
  const [sok, setSok] = useState("");
  const [sted, setSted] = useState<string | null>(null);
  const [type, setType] = useState<Type>("evakuering");
  const [dag, setDag] = useState<"idag" | "igar" | "annen">("idag");
  const [annenDato, setAnnenDato] = useState("");
  const [deltakere, setDeltakere] = useState("");
  const [notat, setNotat] = useState("");
  const [funn, setFunn] = useState("");
  const [sender, setSender] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);

  useEffect(() => {
    sesongdrift
      .steder()
      .then((s) => {
        setSteder(s);
        if (s.length === 1) setSted(s[0].id);
      })
      .catch((e: Error) => setFeil(e.message));
  }, []);

  async function lagre() {
    if (!sted) return setFeil("Velg bygget øvelsen gjaldt");
    const igar = new Date();
    igar.setDate(igar.getDate() - 1);
    const held_on = dag === "idag" ? iso(new Date()) : dag === "igar" ? iso(igar) : lesDato(annenDato);
    if (!held_on) return setFeil("Skriv datoen som 3.11 eller 3.11.2026");
    const antall = deltakere.trim() ? Number(deltakere.trim()) : null;
    if (antall !== null && !(Number.isInteger(antall) && antall >= 0)) return setFeil("Antall deltakere må være et tall");
    setSender(true);
    setFeil(null);
    try {
      await hent(({ signal, header }) =>
        api.POST("/api/brannvern/ovelser", {
          params: { header },
          body: {
            site_id: sted,
            held_on,
            kind: type,
            participants: antall,
            notes: notat.trim() || null,
            findings: funn.trim() || null,
          },
          signal,
        }),
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.back();
    } catch (e) {
      setFeil(`${(e as Error).message}. Prøv igjen når du har dekning.`);
      setSender(false);
    }
  }

  const felt = [styles.felt, { color: c.text, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget }];
  const valg = (valgt: boolean) => [
    styles.valg,
    { borderRadius: radius.control, minHeight: size.touchTarget, borderColor: valgt ? c.action : c.line, backgroundColor: valgt ? c.accentBg : c.surface },
  ];
  const synlige = (steder ?? []).filter((s) => !sok.trim() || s.name.toLowerCase().includes(sok.trim().toLowerCase()));

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
          <Text style={{ color: c.link, fontSize: 17 }}>Avbryt</Text>
        </Pressable>
        <Text style={[styles.tittel, { color: c.text }]}>Før brannøvelse</Text>

        <Text style={[styles.overskrift, { color: c.muted }]}>Bygg</Text>
        {steder === null && !feil && <Text style={{ color: c.muted }}>Henter …</Text>}
        {(steder?.length ?? 0) > 5 && (
          <TextInput value={sok} onChangeText={setSok} placeholder="Søk bygg" placeholderTextColor={c.muted} style={felt} />
        )}
        {synlige.slice(0, 20).map((s) => (
          <Pressable
            key={s.id}
            accessibilityRole="radio"
            accessibilityState={{ selected: sted === s.id }}
            onPress={() => setSted(s.id)}
            style={[valg(sted === s.id), { alignItems: "flex-start", paddingHorizontal: 14 }]}
          >
            <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>{s.name}</Text>
          </Pressable>
        ))}

        <Text style={[styles.overskrift, { color: c.muted }]}>Type</Text>
        <View style={styles.rutenett}>
          {TYPER.map((t) => (
            <Pressable
              key={t.verdi}
              accessibilityRole="radio"
              accessibilityState={{ selected: type === t.verdi }}
              onPress={() => setType(t.verdi)}
              style={[valg(type === t.verdi), { flexBasis: "47%" }]}
            >
              <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{t.tekst}</Text>
            </Pressable>
          ))}
        </View>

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

        <TextInput value={deltakere} onChangeText={setDeltakere} placeholder="Antall deltakere (valgfritt)" placeholderTextColor={c.muted} keyboardType="number-pad" style={[felt, { marginTop: 8 }]} />
        <TextInput value={notat} onChangeText={setNotat} placeholder="Hvordan gikk det? (valgfritt)" placeholderTextColor={c.muted} multiline style={[felt, { minHeight: 72 }]} />
        <TextInput value={funn} onChangeText={setFunn} placeholder="Noe som ikke fungerte? (valgfritt)" placeholderTextColor={c.muted} multiline style={[felt, { minHeight: 72 }]} />
      </ScrollView>

      <View style={[styles.bunn, { borderColor: c.line }]}>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        <Pressable
          accessibilityRole="button"
          onPress={lagre}
          disabled={sender}
          style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton + 4, opacity: sender ? 0.5 : 1 }]}
        >
          <Text style={[styles.knappTekst, { color: c.onAction }]}>{sender ? "Lagrer …" : "Lagre øvelsen"}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 10 },
  tittel: { fontSize: 26, fontWeight: "700" },
  overskrift: { fontSize: 12, fontWeight: "700", letterSpacing: 0.7, textTransform: "uppercase", marginTop: 8 },
  felt: { borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, fontSize: 17 },
  valg: { flex: 1, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  rutenett: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  merknad: { padding: 12, fontSize: 15 },
  bunn: { padding: 16, paddingBottom: 8, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  knapp: { flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" },
  knappTekst: { fontSize: 19, fontWeight: "700" },
});
