// Bildene i full skjerm før de lagres. Sveip mellom dem, og slett de som ble dårlige.
import { useEffect, useRef, type ComponentRef } from "react";
import { Image, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../lib/theme";
import { Knapp } from "./Knapp";

type Props = { bilder: string[]; nr: number; onNr: (nr: number) => void; onSlett: (nr: number) => void; onLukk: () => void };

export function Bildeviser({ bilder, nr, onNr, onSlett, onLukk }: Props) {
  const { c, scheme } = useTheme();
  const inn = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const rulle = useRef<ComponentRef<typeof ScrollView>>(null);
  // Etter en sletting er bredden på innholdet ny, så visningen må flyttes til bildet som står for tur.
  useEffect(() => rulle.current?.scrollTo({ x: nr * width, animated: false }), [bilder.length, width]);

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: scheme === "dark" ? c.bg : c.text }]}>
      <ScrollView
        ref={rulle}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        contentOffset={{ x: nr * width, y: 0 }}
        onMomentumScrollEnd={(e) => onNr(Math.min(bilder.length - 1, Math.max(0, Math.round(e.nativeEvent.contentOffset.x / width))))}
        style={{ flex: 1 }}
      >
        {bilder.map((uri, i) => (
          <Image key={uri + i} source={{ uri }} resizeMode="contain" style={{ width, height: "100%" }} accessibilityLabel={`Bilde ${i + 1} av ${bilder.length}`} />
        ))}
      </ScrollView>
      {bilder.length > 1 && (
        <Text style={[styles.teller, { top: inn.top + 12, color: c.text, backgroundColor: c.surface }]}>
          {nr + 1} av {bilder.length}
        </Text>
      )}
      <View style={[styles.rad, { backgroundColor: c.surface, paddingBottom: Math.max(inn.bottom, 12) + 8 }]}>
        <View style={{ flex: 1 }}>
          <Knapp variant="sekundar" tekst={bilder.length === 1 ? "Ta på nytt" : "Slett bildet"} onPress={() => onSlett(nr)} />
        </View>
        <View style={{ flex: 1 }}>
          <Knapp variant="sekundar" tekst={bilder.length === 1 ? "Bruk bildet" : "Bruk bildene"} onPress={onLukk} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  teller: { position: "absolute", alignSelf: "center", fontSize: 15, fontWeight: "600", fontVariant: ["tabular-nums"], paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, overflow: "hidden" },
  rad: { flexDirection: "row", gap: 10, paddingHorizontal: 20, paddingTop: 14 },
});
