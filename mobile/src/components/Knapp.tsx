// Knappene i appen: én blå hovedknapp per skjerm og rolige sekundærknapper. Krymper litt og gir et lett
// dunk i hånden når man trykker, som knapper i iOS. Ingen skygger eller glød.
import * as Haptics from "expo-haptics";
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text } from "react-native";
import { useTheme } from "../lib/theme";
import { Ikon, type IkonNavn } from "./Ikon";

type Props = {
  tekst: string;
  onPress: () => void;
  ikon?: IkonNavn;
  /** Viser spinner og stopper nye trykk. */
  opptatt?: boolean;
  disabled?: boolean;
  variant?: "hoved" | "sekundar";
  children?: ReactNode;
};

export function Knapp({ tekst, onPress, ikon, opptatt, disabled, variant = "hoved" }: Props) {
  const { c, radius, size } = useTheme();
  const hoved = variant === "hoved";
  const farge = hoved ? c.onAction : c.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy: !!opptatt, disabled: !!disabled }}
      disabled={disabled || opptatt}
      onPress={() => {
        void Haptics.impactAsync(hoved ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        onPress();
      }}
      style={({ pressed }) => [
        styles.knapp,
        hoved
          ? { backgroundColor: c.action, minHeight: size.primaryButton + 4 }
          : { backgroundColor: c.surface, borderColor: c.line, borderWidth: StyleSheet.hairlineWidth * 2, minHeight: size.touchTarget + 4 },
        { borderRadius: radius.control, opacity: disabled ? 0.5 : pressed ? 0.9 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] },
      ]}
    >
      {opptatt ? <ActivityIndicator color={farge} /> : ikon ? <Ikon navn={ikon} farge={farge} str={hoved ? 22 : 20} /> : null}
      <Text style={[hoved ? styles.hovedTekst : styles.sekTekst, { color: farge }]}>{tekst}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  knapp: { flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  hovedTekst: { fontSize: 18, fontWeight: "600", letterSpacing: -0.2 },
  sekTekst: { fontSize: 17, fontWeight: "600" },
});
