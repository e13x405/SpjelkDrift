// Ny oppgave fra driftsleder i felt: hva, hvor, hvem og når, med bilder. Virker uten dekning;
// sted, folk og sjekklister huskes fra sist appen hadde kontakt. Forvalg: stedet du står på, og hvem og
// frist som du valgte sist.
import type { Schemas } from "@spjelkdrift/api";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Bilder } from "../components/Bilder";
import { huskSist, naermesteSted, sist } from "../lib/forvalg";
import { nyOppgave } from "../lib/kjerne";
import * as lager from "../lib/lager";
import { hent, sesongdrift } from "../lib/sesongdrift";
import { api } from "../lib/session";
import { synkNa } from "../lib/synk";
import { useTheme } from "../lib/theme";

type Sted = Awaited<ReturnType<typeof sesongdrift.steder>>[number];
type Person = Pick<Schemas["Member"], "id" | "name">;
type Mal = Pick<Schemas["ChecklistTemplate"], "id" | "name">;
type Valg = { personer: Person[]; maler: Mal[]; meg: string | null };
type Frist = "ingen" | "idag" | "imorgen" | "annen";
type Sist = { hvem: string; frist: Frist; mal: string | null };
const VALG = "ny_oppgave_valg";

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** «3.11.2026» eller «3.11» (i år) til YYYY-MM-DD. */
function lesDato(t: string): string | null {
  const m = t.trim().match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?$/);
  if (!m) return null;
  const d = new Date(Number(m[3] ?? new Date().getFullYear()), Number(m[2]) - 1, Number(m[1]));
  return d.getDate() === Number(m[1]) ? iso(d) : null;
}

/** Folk som kan få oppgaver, maler og egen bruker-id. Fra serveren, ellers fra forrige gang. */
async function hentValg(): Promise<Valg> {
  try {
    const [me, medlemmer, maler] = await Promise.all([
      hent(({ signal }) => api.GET("/api/me", { signal })),
      hent(({ signal, header }) => api.GET("/api/org/medlemmer", { params: { header }, signal })),
      hent(({ signal, header }) => api.GET("/api/sjekklister", { params: { header }, signal })),
    ]);
    const valg: Valg = {
      meg: me.user.id,
      personer: medlemmer
        .filter((m) => !m.disabled && m.role !== "kunde" && m.role !== "leser" && m.id !== me.user.id)
        .map((m) => ({ id: m.id, name: m.name }))
        .sort((a, b) => a.name.localeCompare(b.name, "nb")),
      maler: maler.filter((m) => !m.archived).map((m) => ({ id: m.id, name: m.name })),
    };
    await lager.skrivMellomlager(VALG, valg);
    return valg;
  } catch {
    return (await lager.lesNokkel<Valg>(VALG)) ?? { personer: [], maler: [], meg: null };
  }
}

export default function NyOppgave() {
  const { c, radius, size } = useTheme();
  const [steder, setSteder] = useState<Sted[]>([]);
  const [valg, setValg] = useState<Valg>({ personer: [], maler: [], meg: null });
  const [tittel, setTittel] = useState("");
  const [beskrivelse, setBeskrivelse] = useState("");
  const [sok, setSok] = useState("");
  const [sted, setSted] = useState<string | null>(null);
  const [stedForvalgt, setStedForvalgt] = useState(false);
  const [mal, setMal] = useState<string | null>(null);
  const [hvem, setHvem] = useState<"meg" | "ufordelt" | string>("ufordelt");
  const [frist, setFrist] = useState<Frist>("ingen");
  const [annenDato, setAnnenDato] = useState("");
  const [bilder, setBilder] = useState<string[]>([]);
  const [sender, setSender] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const alle = await sesongdrift.steder().catch(async () => (await lager.lesMellomlager()).steder);
      setSteder(alle);
      // Står du på et sted, er det trolig der oppgaven gjelder.
      const her = await naermesteSted(alle);
      if (her) {
        setSted((s) => s ?? her.id);
        setStedForvalgt(true);
      }
    })();
    void (async () => {
      const [v, s] = await Promise.all([hentValg(), sist<Sist>("ny_oppgave")]);
      setValg(v);
      // Samme som sist, så lenge personen fortsatt kan få oppgaver.
      if (s.hvem && (s.hvem === "meg" || s.hvem === "ufordelt" || v.personer.some((p) => p.id === s.hvem))) setHvem(s.hvem);
      if (s.frist && s.frist !== "annen") setFrist(s.frist);
      // Samme sjekkliste som sist, så lenge den finnes. Trykk på den for å fjerne den.
      if (s.mal && v.maler.some((m) => m.id === s.mal)) setMal(s.mal);
    })();
  }, []);

  async function lagre() {
    if (!tittel.trim()) return setFeil("Skriv hva som skal gjøres");
    let due_date: string | null = null;
    if (frist === "idag") due_date = iso(new Date());
    if (frist === "imorgen") {
      const d = new Date();
      d.setDate(d.getDate() + 1);
      due_date = iso(d);
    }
    if (frist === "annen") {
      due_date = lesDato(annenDato);
      if (!due_date) return setFeil("Skriv fristen som 3.11 eller 3.11.2026");
    }
    const assigned_to = hvem === "ufordelt" ? null : hvem === "meg" ? valg.meg : hvem;
    if (hvem === "meg" && !valg.meg) return setFeil("Appen vet ikke hvem du er ennå. Prøv igjen med dekning.");
    setSender(true);
    setFeil(null);
    await huskSist<Sist>("ny_oppgave", { hvem, frist, mal });
    await nyOppgave(
      { title: tittel.trim(), description: beskrivelse.trim() || null, site_id: sted, template_id: mal, assigned_to, due_date },
      bilder,
    );
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    void synkNa();
    router.back();
  }

  const felt = [styles.felt, { color: c.text, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget }];
  const knapp = (valgt: boolean) => [
    styles.valg,
    { borderRadius: radius.control, minHeight: size.touchTarget, borderColor: valgt ? c.action : c.line, backgroundColor: valgt ? c.accentBg : c.surface },
  ];
  const treff = sok.trim() ? steder.filter((s) => s.name.toLowerCase().includes(sok.trim().toLowerCase())).slice(0, 8) : [];
  const valgtSted = steder.find((s) => s.id === sted);
  const folk: [string, string][] = [
    ["ufordelt", "Ufordelt"],
    ["meg", "Meg"],
    ...valg.personer.map((p): [string, string] => [p.id, p.name]),
  ];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
          <Text style={{ color: c.link, fontSize: 17 }}>Avbryt</Text>
        </Pressable>
        <Text style={[styles.tittel, { color: c.text }]}>Ny oppgave</Text>

        <TextInput value={tittel} onChangeText={setTittel} placeholder="Hva skal gjøres?" placeholderTextColor={c.muted} style={felt} />
        <TextInput value={beskrivelse} onChangeText={setBeskrivelse} placeholder="Mer om oppgaven (valgfritt)" placeholderTextColor={c.muted} multiline style={[felt, { minHeight: 72 }]} />

        <Text style={[styles.overskrift, { color: c.muted }]}>Sted</Text>
        {valgtSted ? (
          <Pressable accessibilityRole="button" onPress={() => setSted(null)} style={[knapp(true), styles.mellom]}>
            <View style={{ flexShrink: 1, paddingVertical: 6 }}>
              <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>{valgtSted.name}</Text>
              {stedForvalgt && <Text style={{ color: c.muted, fontSize: 14 }}>Du står her</Text>}
            </View>
            <Text style={{ color: c.link, fontSize: 15 }}>Fjern</Text>
          </Pressable>
        ) : (
          <TextInput value={sok} onChangeText={setSok} placeholder="Søk sted (valgfritt)" placeholderTextColor={c.muted} style={felt} />
        )}
        {!valgtSted &&
          treff.map((s) => (
            <Pressable
              key={s.id}
              accessibilityRole="button"
              onPress={() => {
                setSted(s.id);
                setStedForvalgt(false);
                setSok("");
              }}
              style={[knapp(false), { alignItems: "flex-start", paddingHorizontal: 14 }]}
            >
              <Text style={{ color: c.text, fontSize: 17 }}>{s.name}</Text>
            </Pressable>
          ))}

        <Text style={[styles.overskrift, { color: c.muted }]}>Hvem</Text>
        <View style={styles.rutenett}>
          {folk.map(([v, navn]) => (
            <Pressable key={v} accessibilityRole="radio" accessibilityState={{ selected: hvem === v }} onPress={() => setHvem(v)} style={[knapp(hvem === v), { flexBasis: "47%" }]}>
              <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }} numberOfLines={1}>
                {navn}
              </Text>
            </Pressable>
          ))}
        </View>

        <Text style={[styles.overskrift, { color: c.muted }]}>Frist</Text>
        <View style={styles.rutenett}>
          {(
            [
              ["ingen", "Ingen"],
              ["idag", "I dag"],
              ["imorgen", "I morgen"],
              ["annen", "Annen dag"],
            ] as const
          ).map(([v, tekst]) => (
            <Pressable key={v} accessibilityRole="radio" accessibilityState={{ selected: frist === v }} onPress={() => setFrist(v)} style={[knapp(frist === v), { flexBasis: "47%" }]}>
              <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{tekst}</Text>
            </Pressable>
          ))}
        </View>
        {frist === "annen" && (
          <TextInput value={annenDato} onChangeText={setAnnenDato} placeholder="Dato, f.eks. 3.11" placeholderTextColor={c.muted} keyboardType="numbers-and-punctuation" style={felt} />
        )}

        {valg.maler.length > 0 && (
          <>
            <Text style={[styles.overskrift, { color: c.muted }]}>Sjekkliste (valgfritt)</Text>
            <View style={styles.rutenett}>
              {valg.maler.map((m) => (
                <Pressable
                  key={m.id}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: mal === m.id }}
                  onPress={() => setMal(mal === m.id ? null : m.id)}
                  style={[knapp(mal === m.id), { flexBasis: "47%", paddingHorizontal: 8 }]}
                >
                  <Text style={{ color: c.text, fontSize: 15, fontWeight: "600" }} numberOfLines={2}>
                    {m.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          </>
        )}

        <Text style={[styles.overskrift, { color: c.muted }]}>Bilder</Text>
        <Bilder bilder={bilder} endre={setBilder} />
      </ScrollView>

      <View style={[styles.bunn, { borderColor: c.line }]}>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        <Pressable
          accessibilityRole="button"
          onPress={lagre}
          disabled={sender}
          style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton + 4, opacity: sender ? 0.5 : 1 }]}
        >
          <Text style={[styles.knappTekst, { color: c.onAction }]}>{sender ? "Lagrer …" : "Lag oppgaven"}</Text>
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
  mellom: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 14 },
  rutenett: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  merknad: { padding: 12, fontSize: 15 },
  bunn: { padding: 16, paddingBottom: 8, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  knapp: { flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" },
  knappTekst: { fontSize: 19, fontWeight: "600" },
});
