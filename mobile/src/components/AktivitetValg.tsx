// Hva turen gjelder: brøyting, strøing og så videre. Velges før start og gjelder hele turen. Det sjåføren valgte sist,
// står klart, så de fleste turer startes uten å røre det.
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { AKTIVITETER, type Aktivitet } from "../lib/sesongdrift";
import { useTheme } from "../lib/theme";
import { useTur } from "../lib/tur";
import { Ikon } from "./Ikon";
import { Segment } from "./Segment";

/** De to vanligste ligger framme. Resten ligger bak det siste feltet, som viser navnet når en av dem er valgt. */
export const VANLIGE: Aktivitet[] = ["broyting", "stroing"];
export const ANDRE = AKTIVITETER.filter((a) => !VANLIGE.includes(a.verdi));

export function AktivitetValg() {
  const { c, radius, size } = useTheme();
  const { aktivitet, velgAktivitet } = useTur();
  const [apen, setApen] = useState(false);
  const annen = ANDRE.find((a) => a.verdi === aktivitet);
  function velg(a: Aktivitet) {
    void velgAktivitet(a);
    setApen(false);
  }
  return (
    <View style={{ gap: 8 }}>
      {apen && (
        <View style={{ backgroundColor: c.surface, borderRadius: radius.card, overflow: "hidden" }}>
          {ANDRE.map((a, i) => (
            <Pressable
              key={a.verdi}
              accessibilityRole="radio"
              accessibilityState={{ selected: a.verdi === aktivitet }}
              onPress={() => velg(a.verdi)}
              style={({ pressed }) => [
                styles.rad,
                { minHeight: size.primaryButton, backgroundColor: pressed ? c.raised : "transparent" },
                i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
              ]}
            >
              <Text style={{ flex: 1, color: c.text, fontSize: 17 }}>{a.navn}</Text>
              {a.verdi === aktivitet && <Ikon navn="hake" farge={c.link} str={20} />}
            </Pressable>
          ))}
        </View>
      )}
      <Segment<Aktivitet | "andre">
        valg={[
          ...AKTIVITETER.filter((a) => VANLIGE.includes(a.verdi)),
          { verdi: "andre", navn: annen?.navn ?? "Annet …", etikett: "Andre aktiviteter" },
        ]}
        valgt={annen ? "andre" : aktivitet}
        onVelg={(v) => (v === "andre" ? setApen((x) => !x) : velg(v))}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  rad: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16 },
});
