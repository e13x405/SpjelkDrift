// Bilder som legges ved en oppgave eller et avvik. Bildene kopieres inn i appen med en gang,
// så de ikke forsvinner om kameraets mellomlager tømmes før de er sendt.
import * as ImagePicker from "expo-image-picker";
import { Alert, Image, Pressable, StyleSheet, Text, View } from "react-native";
import { taVarePaBilde } from "../lib/kjerne";
import { Ikon } from "./Ikon";
import { useTheme } from "../lib/theme";

type Props = { bilder: string[]; endre: (b: string[]) => void };

/** Bare en kameraknapp: trykk tar bilde, hold inne velger fra bildene. Bildene vises med `BildeRad`. */
export function Kameraknapp({ bilder, endre }: Props) {
  const { c, radius, size } = useTheme();
  const hent = useHent(bilder, endre);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Ta bilde"
      accessibilityHint="Hold inne for å velge fra bildene"
      onPress={() => void hent(true)}
      onLongPress={() => void hent(false)}
      style={[styles.kamera, { width: size.touchTarget, height: size.touchTarget, borderColor: c.line, backgroundColor: c.bg, borderRadius: radius.control }]}
    >
      <Ikon navn="kamera" farge={c.text} str={22} />
      {bilder.length > 0 && <Text style={[styles.antall, { backgroundColor: c.text, color: c.bg }]}>{bilder.length}</Text>}
    </Pressable>
  );
}

/** Små bilder på rad. Hold inne for å fjerne. */
export function BildeRad({ bilder, endre }: Props) {
  const { c, radius } = useTheme();
  if (bilder.length === 0) return null;
  return (
    <View style={styles.rad}>
      {bilder.map((b) => (
        <Pressable key={b} accessibilityLabel="Fjern bildet" onLongPress={() => endre(bilder.filter((x) => x !== b))}>
          <Image source={{ uri: b }} style={[styles.liten, { borderRadius: radius.control, borderColor: c.line }]} />
        </Pressable>
      ))}
    </View>
  );
}

/** Åpner kameraet eller bildene, og gir adressen til kopien i appen. Null når brukeren avbryter. `kvadrat` lar brukeren beskjære. */
export async function hentBilde(kamera: boolean, kvadrat = false): Promise<string | null> {
  const tillatelse = kamera
    ? await ImagePicker.requestCameraPermissionsAsync()
    : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!tillatelse.granted) {
    Alert.alert("Mangler tilgang", kamera ? "Gi SpjelkDrift tilgang til kameraet i Innstillinger." : "Gi SpjelkDrift tilgang til bildene i Innstillinger.");
    return null;
  }
  const valg = {
    mediaTypes: "images" as const,
    quality: 0.6,
    exif: false,
    ...(kvadrat && { allowsEditing: true, aspect: [1, 1] as [number, number] }),
  };
  const svar = kamera ? await ImagePicker.launchCameraAsync(valg) : await ImagePicker.launchImageLibraryAsync(valg);
  if (svar.canceled || !svar.assets[0]) return null;
  return taVarePaBilde(svar.assets[0].uri);
}

export function useHent(bilder: string[], endre: (b: string[]) => void) {
  return async function hent(kamera: boolean) {
    const bilde = await hentBilde(kamera);
    if (bilde) endre([...bilder, bilde]);
  };
}

export function Bilder({ bilder, endre }: Props) {
  const { c, radius, size } = useTheme();

  const hent = useHent(bilder, endre);

  const knapp = [styles.knapp, { borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget }];

  return (
    <View style={{ gap: 8 }}>
      {bilder.length > 0 && (
        <View style={styles.rad}>
          {bilder.map((b) => (
            <Pressable
              key={b}
              accessibilityLabel="Fjern bildet"
              onLongPress={() => endre(bilder.filter((x) => x !== b))}
            >
              <Image source={{ uri: b }} style={[styles.bilde, { borderRadius: radius.control, borderColor: c.line }]} />
            </Pressable>
          ))}
        </View>
      )}
      <View style={styles.rad}>
        <Pressable accessibilityRole="button" onPress={() => hent(true)} style={knapp}>
          <Text style={[styles.tekst, { color: c.text }]}>Ta bilde</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => hent(false)} style={knapp}>
          <Text style={[styles.tekst, { color: c.text }]}>Velg bilde</Text>
        </Pressable>
      </View>
      {bilder.length > 0 && <Text style={{ color: c.muted, fontSize: 13 }}>Hold inne på et bilde for å fjerne det.</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  rad: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  kamera: { borderWidth: 1, alignItems: "center", justifyContent: "center" },
  antall: { position: "absolute", top: -6, right: -6, minWidth: 20, height: 20, borderRadius: 10, overflow: "hidden", fontSize: 12, fontWeight: "600", textAlign: "center", lineHeight: 20 },
  liten: { width: 64, height: 64, borderWidth: StyleSheet.hairlineWidth },
  bilde: { width: 88, height: 88, borderWidth: StyleSheet.hairlineWidth },
  knapp: { flex: 1, borderWidth: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
  tekst: { fontSize: 16, fontWeight: "600" },
});
