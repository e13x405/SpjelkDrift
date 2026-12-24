// Hvordan man kommer inn, på arket: koden eller kortet er det sjåføren leter etter, så det står tydeligst.
// Bommer som åpnes med telefonen, får en egen ringeknapp når bilen ikke er i fart.
import { StyleSheet, Text, View } from "react-native";
import type { Adkomst as Data } from "@spjelkdrift/api";
import { ring } from "../lib/ring";
import { useTheme } from "../lib/theme";
import { Ikon } from "./Ikon";
import { Knapp } from "./Knapp";

/** En server eller et mellomlager fra før «hvem har tilgang» mangler feltet. Da antar vi at det går bra. */
export const utenTilgang = (a: Data) => a.has_access === false;

/** `medNummer`: nummeret står i teksten, når det ikke er noen knapp ved siden av. */
export function Adkomst({ adkomst: a, medNummer = false }: { adkomst: Data; medNummer?: boolean }) {
  const { c } = useTheme();
  const deler = [
    { navn: "Portkode", verdi: a.code },
    { navn: "Kort", verdi: a.card },
    { navn: "Ring", verdi: medNummer ? a.phone : null },
  ].filter((d) => !!d.verdi);
  if (deler.length === 0 && !utenTilgang(a)) return null;
  return (
    <View accessible style={{ marginTop: 4, gap: 2 }}>
      {deler.map((d) => (
        <View key={d.navn} style={styles.rad}>
          <Ikon navn={d.navn === "Ring" ? "telefon" : "lås"} farge={c.muted} str={17} />
          <Text style={[styles.tekst, { color: c.muted }]} numberOfLines={medNummer ? 1 : 2}>
            {d.navn} <Text style={{ color: c.text, fontWeight: "600" }}>{d.verdi}</Text>
          </Text>
        </View>
      ))}
      {utenTilgang(a) && <Text style={{ color: c.warn, fontSize: 15 }}>Du mangler tilgang her</Text>}
    </View>
  );
}

export function RingBommen({ nr }: { nr: string }) {
  return <Knapp variant="sekundar" ikon="telefon" tekst="Ring for å åpne" etikett={`Ring ${nr} for å åpne`} onPress={() => ring(nr)} />;
}

const styles = StyleSheet.create({
  rad: { flexDirection: "row", alignItems: "center", gap: 6 },
  tekst: { flexShrink: 1, fontSize: 17, fontVariant: ["tabular-nums"] },
});
