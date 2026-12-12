// Bilder som legges ved en oppgave eller et avvik. Bildene kopieres inn i appen med en gang,
// så de ikke forsvinner om kameraets mellomlager tømmes før de er sendt.
import * as ImagePicker from "expo-image-picker";
import { Alert, Image, Pressable, StyleSheet, Text, View } from "react-native";
import { taVarePaBilde } from "../lib/kjerne";
import { useTheme } from "../lib/theme";

export function Bilder({ bilder, endre }: { bilder: string[]; endre: (b: string[]) => void }) {
  const { c, radius, size } = useTheme();

  async function hent(kamera: boolean) {
    const tillatelse = kamera
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!tillatelse.granted) {
      Alert.alert("Mangler tilgang", kamera ? "Gi SpjelkDrift tilgang til kameraet i Innstillinger." : "Gi SpjelkDrift tilgang til bildene i Innstillinger.");
      return;
    }
    const valg = { mediaTypes: "images" as const, quality: 0.6, exif: false };
    const svar = kamera ? await ImagePicker.launchCameraAsync(valg) : await ImagePicker.launchImageLibraryAsync(valg);
    if (svar.canceled || !svar.assets[0]) return;
    endre([...bilder, await taVarePaBilde(svar.assets[0].uri)]);
  }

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
  bilde: { width: 88, height: 88, borderWidth: StyleSheet.hairlineWidth },
  knapp: { flex: 1, borderWidth: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
  tekst: { fontSize: 16, fontWeight: "600" },
});
