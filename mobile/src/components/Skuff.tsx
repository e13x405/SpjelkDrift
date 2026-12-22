// Delen av bunnarket som dras fram, som i Apple Kart. Arket er lavt til vanlig, og kartet synes over det hele tiden.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, PanResponder, StyleSheet, View } from "react-native";
import { useTheme } from "../lib/theme";

type Props = {
  apen: boolean;
  onApen: (apen: boolean) => void;
  /** Synes alltid. Her tar man tak for å dra. */
  topp: ReactNode;
  /** Synes alltid, men kan ikke dras i, så knapper som holdes inne får være i fred. */
  fast?: ReactNode;
  /** Kommer fram når arket er dratt opp. */
  children: ReactNode;
};

const FJAER = { useNativeDriver: false, bounciness: 0, speed: 16, overshootClamping: true };

export function Skuff({ apen, onApen, topp, fast, children }: Props) {
  const { c } = useTheme();
  const [innhold, setInnhold] = useState(0);
  const hoyde = useRef(new Animated.Value(0)).current;
  // Håndtereren lages én gang, så den leser siste verdier herfra.
  const siste = useRef({ apen, innhold, onApen });
  siste.current = { apen, innhold, onApen };

  useEffect(() => {
    Animated.spring(hoyde, { ...FJAER, toValue: apen ? innhold : 0 }).start();
  }, [apen, innhold]);

  const dra = useMemo(() => {
    const slipp = (dy: number, vy: number) => {
      const { apen: var_, innhold: maks, onApen: si } = siste.current;
      const ned = vy > 0.4 || (Math.abs(vy) <= 0.4 && (var_ ? maks : 0) - dy < maks / 2);
      Animated.spring(hoyde, { ...FJAER, toValue: ned ? 0 : maks }).start();
      if (ned === var_) si(!ned);
    };
    return PanResponder.create({
      // Bare tydelige drag opp eller ned tas over, så trykk på knappene virker som før.
      onMoveShouldSetPanResponderCapture: (_e, g) => Math.abs(g.dy) > 8 && Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderMove: (_e, g) => {
        const { apen: var_, innhold: maks } = siste.current;
        hoyde.setValue(Math.min(maks, Math.max(0, (var_ ? maks : 0) - g.dy)));
      },
      onPanResponderRelease: (_e, g) => slipp(g.dy, g.vy),
      onPanResponderTerminate: (_e, g) => slipp(g.dy, 0),
    });
  }, []);

  return (
    <View>
      <View {...dra.panHandlers}>
        <View style={styles.handtak}>
          <View style={[styles.strek, { backgroundColor: c.line }]} />
        </View>
        {topp}
      </View>
      {fast}
      <Animated.View
        style={{ height: hoyde, overflow: "hidden" }}
        pointerEvents={apen ? "auto" : "none"}
        accessibilityElementsHidden={!apen}
        importantForAccessibility={apen ? "auto" : "no-hide-descendants"}
      >
        <View style={styles.innhold} onLayout={(e) => setInnhold(e.nativeEvent.layout.height)}>
          {children}
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  handtak: { alignItems: "center", paddingTop: 8, paddingBottom: 8 },
  strek: { width: 40, height: 5, borderRadius: 3 },
  innhold: { position: "absolute", left: 0, right: 0, top: 0 },
});
