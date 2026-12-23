// «Kari vil hjelpe deg»: spørsmålet vises øverst på turskjermen til sjåføren har svart.
import { Knapp } from "./Knapp";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { sesongdrift, type Hjelp } from "../lib/sesongdrift";
import { useTheme } from "../lib/theme";

export function HjelpSporsmal({ topp, onVises }: { topp: number; onVises: (vises: boolean) => void }) {
  const { c } = useTheme();
  const [sporsmal, setSporsmal] = useState<Hjelp["requests"][number] | null>(null);

  useEffect(() => {
    let borte = false;
    const les = () =>
      void sesongdrift.hjelp().then((h) => !borte && setSporsmal(h.requests[0] ?? null)).catch(() => {});
    les();
    const id = setInterval(les, 20_000);
    return () => {
      borte = true;
      clearInterval(id);
    };
  }, []);

  // Kortet dekker tiden og knappene øverst, så de skjules mens det vises.
  useEffect(() => {
    onVises(!!sporsmal);
    return () => onVises(false);
  }, [!!sporsmal]);

  if (!sporsmal) return null;

  async function svar(ja: boolean) {
    const id = sporsmal!.id;
    setSporsmal(null);
    // Går det ikke (uten dekning), dukker spørsmålet opp igjen.
    await sesongdrift.svarPaHjelp(id, ja).catch(() => {});
  }

  return (
    <View style={[styles.kort, { top: topp, backgroundColor: c.surface, borderColor: c.line }]}>
      <Text style={{ color: c.text, fontSize: 19, fontWeight: "600" }}>{sporsmal.user_name} vil hjelpe deg</Text>
      <Knapp tekst="Ja, takk" onPress={() => void svar(true)} />
      <Knapp variant="sekundar" tekst="Ikke nå" onPress={() => void svar(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  kort: { position: "absolute", left: 12, right: 12, padding: 16, gap: 12, borderWidth: StyleSheet.hairlineWidth, borderRadius: 24 },
});
