// Hjelp en kollega: hvem som er ute, hvor mye som er igjen, og ett trykk for å spørre. Krever dekning.
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AktivitetValg } from "../components/AktivitetValg";
import { Knapp } from "../components/Knapp";
import { Tom } from "../components/Liste";
import { Profilbilde } from "../components/Profilbilde";
import { Tilbake } from "../components/Tilbake";
import { klarTilStart } from "../lib/posisjonstilgang";
import { sesongdrift, type Kollega } from "../lib/sesongdrift";
import { useTheme } from "../lib/theme";
import { useTur } from "../lib/tur";
import { useMeg } from "../lib/useMeg";

export default function Kolleger() {
  const { c, radius } = useTheme();
  const { tur, ruter, start } = useTur();
  const { turskjerm } = useMeg();
  const [kolleger, setKolleger] = useState<Kollega[] | null>(null);
  const [feil, setFeil] = useState<string | null>(null);
  const [opptatt, setOpptatt] = useState(false);

  const les = useCallback(async () => {
    try {
      setKolleger((await sesongdrift.hjelp()).colleagues);
      setFeil(null);
    } catch {
      setFeil("Får ikke kontakt. Du må ha dekning for å hjelpe en kollega.");
    }
  }, []);

  // Svaret fra kollegaen skal dukke opp uten at man må gjøre noe.
  useEffect(() => {
    void les();
    const id = setInterval(() => void les(), 5_000);
    return () => clearInterval(id);
  }, [les]);

  async function spor(k: Kollega) {
    setOpptatt(true);
    await sesongdrift.sporOmAHjelpe(k.trip_id).catch(() => setFeil("Fikk ikke sendt spørsmålet. Prøv igjen."));
    await les();
    setOpptatt(false);
  }

  async function hjelp(k: Kollega) {
    const rute = ruter.find((r) => r.id === k.route_id);
    if (!rute) return setFeil("Ruta er ikke hentet ennå. Vent litt og prøv igjen.");
    if (!(await klarTilStart())) return;
    setOpptatt(true);
    const melding = await start(rute, undefined, { tripId: k.trip_id, navn: k.user_name.split(" ")[0] });
    setOpptatt(false);
    if (melding) setFeil(melding);
    else router.dismissTo(turskjerm);
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold}>
        <Tilbake />
        <Text style={[styles.tittel, { color: c.text }]}>Hjelp en kollega</Text>
        {feil && <Text style={{ color: c.crit, fontSize: 15 }}>{feil}</Text>}
        {tur && <Text style={{ color: c.muted, fontSize: 15 }}>Avslutt turen din før du hjelper en annen.</Text>}
        {kolleger?.length === 0 && <Tom ikon="person" tittel="Ingen andre er ute" tekst="Kolleger som kjører en rute, dukker opp her." />}
        {!tur && kolleger?.some((k) => k.request === "godtatt") && <AktivitetValg />}
        {kolleger?.map((k) => (
          <View key={k.trip_id} style={[styles.kort, { backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.card }]}>
            <View style={styles.hvem}>
              <Profilbilde brukerId={k.user_id} navn={k.user_name} str={44} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.text, fontSize: 19, fontWeight: "600" }}>{k.user_name}</Text>
                <Text style={{ color: c.muted, fontSize: 15 }}>
                  {k.route_name} · {k.remaining} av {k.total} igjen
                </Text>
              </View>
            </View>
            {!tur &&
              (k.request === "godtatt" ? (
                <Knapp tekst="Start å hjelpe" ikon="spill" onPress={() => void hjelp(k)} opptatt={opptatt} />
              ) : (
                <Knapp
                  variant="sekundar"
                  tekst={k.request === "venter" ? "Venter på svar …" : k.request === "avslatt" ? "Spør igjen" : "Spør om å hjelpe"}
                  onPress={() => void spor(k)}
                  disabled={k.request === "venter" || opptatt}
                />
              ))}
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, gap: 10 },
  tittel: { fontSize: 34, fontWeight: "700", letterSpacing: -0.8 },
  kort: { padding: 16, gap: 8 },
  hvem: { flexDirection: "row", alignItems: "center", gap: 12 },
});
