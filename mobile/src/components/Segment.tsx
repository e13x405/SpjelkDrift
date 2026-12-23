// Valg mellom to eller tre ting på samme linje, som segmentkontrollen i iOS: grått spor, og en lys flate som glir
// til det valgte.
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState } from "react";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";
import { useTheme } from "../lib/theme";

type Props<T extends string> = {
  valg: { verdi: T; navn: string; etikett?: string }[];
  valgt: T;
  onVelg: (v: T) => void;
  /** Oppå et kart trenger sporet en hel flate bak seg. */
  paaKart?: boolean;
};

export function Segment<T extends string>({ valg, valgt, onVelg, paaKart }: Props<T>) {
  const { c, radius, scheme } = useTheme();
  // I mørkt er den valgte flaten lysere enn sporet, som i iOS.
  const flate = scheme === "dark" ? c.line : c.surface;
  const [felt, setFelt] = useState<Record<string, { x: number; bredde: number }>>({});
  const her = felt[valgt];
  const x = useRef(new Animated.Value(0)).current;
  const plassert = useRef(false);
  useEffect(() => {
    if (!her) return;
    // Første gang står flaten på plass med en gang.
    if (plassert.current) Animated.spring(x, { toValue: her.x, bounciness: 0, speed: 22, useNativeDriver: true }).start();
    else x.setValue(her.x);
    plassert.current = true;
  }, [her?.x]);
  return (
    <View style={[styles.spor, { backgroundColor: paaKart && scheme === "dark" ? c.surface : c.raised, borderRadius: radius.control }]}>
      {her && <Animated.View pointerEvents="none" style={[styles.flate, { width: her.bredde, borderRadius: radius.control - 3, backgroundColor: flate, transform: [{ translateX: x }] }]} />}
      {valg.map((v) => (
        <Pressable
          key={v.verdi}
          accessibilityRole="radio"
          accessibilityState={{ selected: v.verdi === valgt }}
          accessibilityLabel={v.etikett ?? v.navn}
          // Ser lav ut, men treffflaten er minst 48.
          hitSlop={{ top: 8, bottom: 8 }}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => {});
            onVelg(v.verdi);
          }}
          onLayout={(e) => {
            const { x: fra, width: bredde } = e.nativeEvent.layout;
            setFelt((f) => (f[v.verdi]?.x === fra && f[v.verdi]?.bredde === bredde ? f : { ...f, [v.verdi]: { x: fra, bredde } }));
          }}
          style={[styles.felt, !paaKart && { flex: 1 }]}
        >
          <Text style={{ color: c.text, fontSize: 15, fontWeight: v.verdi === valgt ? "600" : "400" }} numberOfLines={1}>{v.navn}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  flate: { position: "absolute", left: 0, top: 3, bottom: 3, borderCurve: "continuous" },
  spor: { borderCurve: "continuous", flexDirection: "row", padding: 3 },
  felt: { minHeight: 38, paddingHorizontal: 14, alignItems: "center", justifyContent: "center" },
});
