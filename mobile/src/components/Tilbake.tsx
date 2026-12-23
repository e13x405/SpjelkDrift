// Tilbake-knappen øverst på skjermer som åpnes over fanene: en rolig pil, som i iOS, i stedet for lenketekst.
// Rund knapp på 48 × 48. Med `tittel` står skjermens navn rett under, likt på alle skjermer.
import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTheme } from "../lib/theme";
import { Ikon } from "./Ikon";

export function Tilbake({ onPress, tittel }: { onPress?: () => void; tittel?: string }) {
  const { c, size } = useTheme();
  const knapp = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Tilbake"
      onPress={onPress ?? (() => router.back())}
      hitSlop={8}
      style={({ pressed }) => ({
        width: size.touchTarget,
        height: size.touchTarget,
        borderRadius: size.touchTarget / 2,
        backgroundColor: c.surface,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.5 : 1,
      })}
    >
      <Ikon navn="forrige" farge={c.text} str={24} />
    </Pressable>
  );
  if (!tittel) return knapp;
  return (
    <View style={styles.topp}>
      {knapp}
      {/* Lange navn på steder og ruter får mindre skrift, så de helst holder seg på én linje. */}
      <Text accessibilityRole="header" style={[styles.tittel, tittel.length > 18 && styles.lang, { color: c.text }]}>{tittel}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  topp: { gap: 10, marginBottom: 6 },
  tittel: { fontSize: 34, fontWeight: "700", letterSpacing: -0.8 },
  lang: { fontSize: 28, letterSpacing: -0.6 },
});
