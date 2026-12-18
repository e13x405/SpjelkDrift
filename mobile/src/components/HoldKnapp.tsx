// Knapp som må holdes inne for å gjelde, med en stripe som fylles. Brukes til det som ikke skal kunne skje ved
// et uhell, som å avslutte turen (med hansker, i lomma eller med vott på). Slipper man før tiden, skjer ingenting.
import * as Haptics from "expo-haptics";
import { useRef } from "react";
import { Animated, Easing, Pressable, StyleSheet, Text, View } from "react-native";
import { useTheme } from "../lib/theme";
import { Ikon, type IkonNavn } from "./Ikon";

type Props = {
  tekst: string;
  /** Står i knappen mens den holdes inne. */
  holdTekst?: string;
  ikon?: IkonNavn;
  onFerdig: () => void;
  /** «hoved» er en full knapp, «rolig» en ramme som ikke trekker blikket. */
  variant?: "hoved" | "rolig";
  varighetMs?: number;
};

export function HoldKnapp({ tekst, holdTekst = "Hold inne …", ikon, onFerdig, variant = "rolig", varighetMs = 1200 }: Props) {
  const { c, radius, size } = useTheme();
  const fyll = useRef(new Animated.Value(0)).current;
  const holder = useRef(false);
  const setHold = (v: boolean) => void (holder.current = v);

  const hoved = variant === "hoved";
  const tekstFarge = hoved ? c.onAction : c.text;

  function begynn() {
    setHold(true);
    void Haptics.selectionAsync().catch(() => {});
    fyll.setValue(0);
    Animated.timing(fyll, { toValue: 1, duration: varighetMs, easing: Easing.linear, useNativeDriver: false }).start(({ finished }) => {
      if (!finished || !holder.current) return;
      setHold(false);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      onFerdig();
      fyll.setValue(0);
    });
  }
  function slipp() {
    setHold(false);
    fyll.stopAnimation();
    Animated.timing(fyll, { toValue: 0, duration: 150, useNativeDriver: false }).start();
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={tekst}
      accessibilityHint={`Hold inne i ${Math.round(varighetMs / 100) / 10} sekunder`}
      onPressIn={begynn}
      onPressOut={slipp}
      style={[
        styles.knapp,
        {
          borderRadius: radius.control,
          minHeight: hoved ? size.gloveButton : size.glove,
          backgroundColor: hoved ? c.action : c.bg,
          borderColor: hoved ? c.action : c.line,
          borderWidth: hoved ? 0 : 1,
        },
      ]}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: hoved ? c.onAction : c.critBg, opacity: hoved ? 0.18 : 1, width: fyll.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] }) },
        ]}
      />
      <View style={styles.innhold} pointerEvents="none">
        {ikon && <Ikon navn={ikon} farge={tekstFarge} str={22} />}
        <Text style={{ color: tekstFarge, fontSize: hoved ? 19 : 17, fontWeight: "600" }}>{tekst}</Text>
      </View>
      <Text pointerEvents="none" style={{ color: hoved ? c.onAction : c.muted, fontSize: 13 }}>{holdTekst}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  knapp: { overflow: "hidden", alignItems: "center", justifyContent: "center", paddingHorizontal: 16, paddingVertical: 8 },
  innhold: { flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" },
});
