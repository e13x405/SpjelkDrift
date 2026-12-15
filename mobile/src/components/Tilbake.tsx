// Tilbake-knappen øverst på skjermer som åpnes over fanene: en rolig pil, som i iOS, i stedet for lenketekst.
// Trykkflaten er 48 × 48, og pilen står på linje med innholdet under.
import { router } from "expo-router";
import { Pressable } from "react-native";
import { useTheme } from "../lib/theme";
import { Ikon } from "./Ikon";

export function Tilbake({ onPress }: { onPress?: () => void }) {
  const { c, size } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Tilbake"
      onPress={onPress ?? (() => router.back())}
      hitSlop={8}
      style={({ pressed }) => ({
        width: size.touchTarget,
        height: size.touchTarget,
        marginLeft: -12,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.5 : 1,
      })}
    >
      <Ikon navn="forrige" farge={c.text} str={26} />
    </Pressable>
  );
}
