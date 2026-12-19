// Meld inn et behov: noe som bør gjøres senere og koster penger (et råttent vindu, en ny benk). Det er ikke et
// avvik, som er noe som er galt nå. Sted, kort tekst, hvor mye det haster og et valgfritt anslag. Virker uten
// dekning; lederen godkjenner, utsetter eller avslår i Plan på web.
import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Bilder } from "../components/Bilder";
import { MeldValg } from "../components/MeldValg";
import { NettBanner } from "../components/NettBanner";
import { naermesteSted } from "../lib/forvalg";
import { meldBehov } from "../lib/kjerne";
import * as lager from "../lib/lager";
import { meldLagret } from "../lib/melding";
import { sesongdrift } from "../lib/sesongdrift";
import { synkNa } from "../lib/synk";
import { useTheme } from "../lib/theme";
import { useTur } from "../lib/tur";

type Sted = Awaited<ReturnType<typeof sesongdrift.steder>>[number];
const HASTER = [
  { verdi: 1, tekst: "Haster", hint: "Før det blir verre" },
  { verdi: 2, tekst: "Bør gjøres", hint: "I år" },
  { verdi: 3, tekst: "Kan vente", hint: "Når det passer" },
] as const;

/** «12 500» eller «12500,50» til øre. Tomt gir null, ugyldig gir NaN. */
function kronerTilOre(tekst: string): number | null {
  const t = tekst.replace(/\s/g, "").replace(/kr/i, "").replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN;
}

export default function MeldBehov() {
  const { c, radius, size } = useTheme();
  const { tilkoblet } = useTur();
  const { meld, hms, sted: stedParam } = useLocalSearchParams<{ meld?: string; hms?: string; sted?: string }>();
  const [steder, setSteder] = useState<Sted[]>([]);
  const [sted, setSted] = useState<string | null>(stedParam ?? null);
  const [stedForvalgt, setStedForvalgt] = useState(false);
  const [sok, setSok] = useState("");
  const [tittel, setTittel] = useState("");
  const [beskrivelse, setBeskrivelse] = useState("");
  const [haster, setHaster] = useState<1 | 2 | 3>(2);
  const [anslag, setAnslag] = useState("");
  const [bilder, setBilder] = useState<string[]>([]);
  const [sender, setSender] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const alle = await sesongdrift.steder().catch(async () => (await lager.lesMellomlager()).steder);
      setSteder(alle);
      // Står du på et sted, er det trolig der behovet gjelder.
      const her = await naermesteSted(alle);
      if (her) {
        setSted((s) => s ?? her.id);
        setStedForvalgt(true);
      }
    })();
  }, []);

  async function send() {
    if (!sted) return setFeil("Velg hvilket sted det gjelder");
    if (!tittel.trim()) return setFeil("Skriv kort hva som trengs");
    const ore = kronerTilOre(anslag);
    if (Number.isNaN(ore)) return setFeil("Skriv anslaget som et tall, eller la det stå tomt");
    setSender(true);
    await meldBehov(
      {
      site_id: sted,
      title: tittel.trim(),
      description: beskrivelse.trim() || null,
      urgency: haster,
      estimated_cost_ore: ore,
      },
      bilder,
    );
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    void synkNa();
    meldLagret("Behov meldt", tilkoblet);
    router.back();
  }

  const felt = [styles.felt, { color: c.text, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget }];
  const knapp = (valgt: boolean) => [
    styles.valg,
    { borderRadius: radius.control, minHeight: size.touchTarget + 8, borderColor: valgt ? c.action : c.line, backgroundColor: valgt ? c.accentBg : c.surface },
  ];
  const treff = sok.trim() ? steder.filter((s) => s.name.toLowerCase().includes(sok.trim().toLowerCase())).slice(0, 8) : [];
  const valgtSted = steder.find((s) => s.id === sted);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
          <Text style={{ color: c.link, fontSize: 17 }}>Avbryt</Text>
        </Pressable>
        <NettBanner />
        <Text style={[styles.tittel, { color: c.text }]}>{meld ? "Meld" : "Meld inn et behov"}</Text>
        {meld && <MeldValg valgt="behov" hms={hms === "1"} ved />}
        <Text style={{ color: c.muted, fontSize: 15 }}>Noe som bør gjøres senere og koster penger. Lederen avgjør og legger det i planen.</Text>

        <Text style={[styles.overskrift, { color: c.muted }]}>Sted</Text>
        {valgtSted ? (
          <Pressable accessibilityRole="button" onPress={() => setSted(null)} style={[knapp(true), styles.mellom]}>
            <View style={{ flexShrink: 1, paddingVertical: 6 }}>
              <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>{valgtSted.name}</Text>
              {stedForvalgt && sted === valgtSted.id && <Text style={{ color: c.muted, fontSize: 14 }}>Du står her</Text>}
            </View>
            <Text style={{ color: c.link, fontSize: 15 }}>Bytt</Text>
          </Pressable>
        ) : (
          <TextInput value={sok} onChangeText={setSok} placeholder="Søk sted" placeholderTextColor={c.muted} style={felt} />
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

        <TextInput value={tittel} onChangeText={setTittel} placeholder="Hva trengs?" placeholderTextColor={c.muted} style={[felt, { marginTop: 8 }]} />
        <TextInput value={beskrivelse} onChangeText={setBeskrivelse} placeholder="Mer om det (valgfritt)" placeholderTextColor={c.muted} multiline style={[felt, { minHeight: 80 }]} />

        <Text style={[styles.overskrift, { color: c.muted }]}>Hvor mye haster det?</Text>
        <View style={styles.rad}>
          {HASTER.map((h) => (
            <Pressable key={h.verdi} accessibilityRole="radio" accessibilityState={{ selected: haster === h.verdi }} onPress={() => setHaster(h.verdi)} style={[knapp(haster === h.verdi), { flex: 1 }]}>
              <Text style={{ color: c.text, fontSize: 15, fontWeight: "600" }}>{h.tekst}</Text>
              <Text style={{ color: c.muted, fontSize: 12 }}>{h.hint}</Text>
            </Pressable>
          ))}
        </View>

        <Text style={[styles.overskrift, { color: c.muted }]}>Anslått kostnad (valgfritt)</Text>
        <TextInput value={anslag} onChangeText={setAnslag} placeholder="kr, hvis du vet omtrent" placeholderTextColor={c.muted} keyboardType="decimal-pad" style={felt} />

        <Text style={[styles.overskrift, { color: c.muted }]}>Bilder</Text>
        <Bilder bilder={bilder} endre={setBilder} />
      </ScrollView>

      <View style={[styles.bunn, { borderColor: c.line }]}>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
        <Pressable
          accessibilityRole="button"
          onPress={send}
          disabled={sender}
          style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.primaryButton + 4, opacity: sender ? 0.5 : 1 }]}
        >
          <Text style={[styles.knappTekst, { color: c.onAction }]}>{sender ? "Lagrer …" : "Send"}</Text>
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
  rad: { flexDirection: "row", gap: 8 },
  valg: { borderWidth: 1, paddingHorizontal: 10, paddingVertical: 8, justifyContent: "center" },
  mellom: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14 },
  bunn: { padding: 16, borderTopWidth: StyleSheet.hairlineWidth, gap: 8 },
  merknad: { padding: 10, fontSize: 15 },
  knapp: { alignItems: "center", justifyContent: "center" },
  knappTekst: { fontSize: 18, fontWeight: "600" },
});
