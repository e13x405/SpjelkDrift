// Knappene i appen: én fylt hovedknapp per skjerm, grå sekundærknapper, og bare tekst for det som er minst viktig.
// Alle har samme skrift, avrunding og høyde. Treffflaten er større enn knappen, så den går fint med hansker. Krymper litt og gir et lett
// dunk i hånden når man trykker, som knapper i iOS. Ingen skygger, glød eller rammer.
import * as Haptics from "expo-haptics";
import { useRef } from "react";
import { ActivityIndicator, Animated, Pressable, StyleSheet, Text } from "react-native";
import { useTheme } from "../lib/theme";
import { Ikon, type IkonNavn } from "./Ikon";

type Props = {
  tekst: string;
  onPress: () => void;
  ikon?: IkonNavn;
  /** Viser spinner og stopper nye trykk. */
  opptatt?: boolean;
  disabled?: boolean;
  variant?: "hoved" | "sekundar" | "tekst";
  etikett?: string;
};

export function Knapp({ tekst, onPress, ikon, opptatt, disabled, variant = "hoved", etikett }: Props) {
  const { c, radius, size } = useTheme();
  const hoved = variant === "hoved";
  const farge = hoved ? c.onAction : variant === "tekst" ? c.link : c.text;
  const trykk = useRef(new Animated.Value(0)).current;
  const fjaer = (toValue: number) => Animated.spring(trykk, { toValue, bounciness: 0, speed: toValue ? 50 : 20, useNativeDriver: true }).start();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={etikett ?? tekst}
      hitSlop={{ top: 6, bottom: 6 }}
      accessibilityState={{ busy: !!opptatt, disabled: !!disabled }}
      disabled={disabled || opptatt}
      onPressIn={() => fjaer(1)}
      onPressOut={() => fjaer(0)}
      onPress={() => {
        void Haptics.impactAsync(hoved ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        onPress();
      }}
    >
      <Animated.View
        style={[
          styles.knapp,
          hoved
            ? { backgroundColor: c.action, minHeight: size.primaryButton }
            : { backgroundColor: variant === "tekst" ? "transparent" : c.raised, minHeight: size.touchTarget },
          {
            borderRadius: radius.control,
            opacity: disabled ? 0.5 : trykk.interpolate({ inputRange: [0, 1], outputRange: [1, 0.88] }),
            transform: [{ scale: trykk.interpolate({ inputRange: [0, 1], outputRange: [1, 0.97] }) }],
          },
        ]}
      >
        {opptatt ? <ActivityIndicator color={farge} /> : ikon ? <Ikon navn={ikon} farge={farge} str={20} /> : null}
        <Text style={[styles.tekst, { color: farge }]}>{tekst}</Text>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  knapp: { borderCurve: "continuous", flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  tekst: { fontSize: 17, fontWeight: "600", letterSpacing: -0.2 },
});
