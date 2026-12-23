// Det sjåføren må vite om stedet, som én rolig linje på arket når bilen er nær: hvor snøen skal, hva man må passe på
// og notatet. Et trykk viser hele teksten, med hver ting på sin linje, og hvem man kan ringe.
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ring, somKontakt } from "../lib/ring";
import { omStedet } from "../lib/stedsinfo";
import type { Sted } from "../lib/sesongdrift";
import { useTheme } from "../lib/theme";
import { Ikon } from "./Ikon";
import { Knapp } from "./Knapp";
import { PunktIkon } from "./StedPunkter";

export function StedInfo({ sted, alt }: { sted?: Sted; alt: boolean }) {
  const { c } = useTheme();
  const [trykket, setTrykket] = useState(false);
  const { sno, passPaa } = omStedet(sted);
  const rader = [
    { navn: "Snøen hit", tekst: sno, ikon: <PunktIkon punkt={{ kind: "snoplass" }} str={22} /> },
    { navn: "Pass på", tekst: passPaa, ikon: <PunktIkon punkt={{ kind: "hinder" }} str={22} /> },
    { navn: "Notat", tekst: sted?.note, ikon: <Ikon navn="liste" farge={c.muted} str={20} /> },
  ].filter((r) => !!r.tekst);
  const kontakt = somKontakt(sted);
  if (rader.length === 0 && !kontakt) return null;
  const apen = alt || trykket;
  // Ringeknappen kommer først når infoen er åpnet, så ingen ringer kunden ved et uhell.
  const ringKnapp = kontakt && <Knapp variant="sekundar" ikon="telefon" tekst={`Ring ${kontakt.navn}`} onPress={() => ring(kontakt.nr)} />;
  if (rader.length === 0) return apen ? ringKnapp : null;
  const info = (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: apen }}
      accessibilityLabel={rader.map((r) => `${r.navn}: ${r.tekst}`).join(". ")}
      onPress={() => setTrykket((v) => !v)}
      hitSlop={10}
      style={apen ? styles.apen : styles.linje}
    >
      {rader.map((r, i) => (
        // Lukket får det viktigste teksten, og resten står som symboler, så man ser at det er mer.
        <View key={r.navn} style={[styles.rad, !apen && i === 0 && { flex: 1 }]}>
          {r.ikon}
          {(apen || i === 0) && (
            <Text style={[styles.tekst, { color: c.text }]} numberOfLines={apen ? undefined : 1}>
              {r.tekst}
            </Text>
          )}
        </View>
      ))}
      {!apen && kontakt && <Ikon navn="telefon" farge={c.muted} str={20} />}
      {!apen && <Ikon navn="ned" farge={c.muted} str={18} />}
    </Pressable>
  );
  if (!apen || !ringKnapp) return info;
  return (
    <View style={{ gap: 12 }}>
      {info}
      {ringKnapp}
    </View>
  );
}

const styles = StyleSheet.create({
  linje: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 2 },
  apen: { gap: 8, paddingHorizontal: 2 },
  rad: { flexDirection: "row", alignItems: "center", gap: 10, minWidth: 0 },
  tekst: { flex: 1, fontSize: 17, fontWeight: "500", lineHeight: 22 },
});
