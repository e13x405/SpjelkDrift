// «Kari vil hjelpe deg»: spørsmålet vises øverst på turskjermen til sjåføren har svart.
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { sesongdrift, type Hjelp } from "../lib/sesongdrift";
import { useTheme } from "../lib/theme";

export function HjelpSporsmal({ topp }: { topp: number }) {
  const { c, radius, size } = useTheme();
  const [sporsmal, setSporsmal] = useState<Hjelp["requests"][number] | null>(null);

  useEffect(() => {
    let borte = false;
    const les = () =>
      void sesongdrift.hjelp().then((h) => !borte && setSporsmal(h.requests[0] ?? null)).catch(() => {});
    les();
    const id = setInterval(les, 20_000);
    return () => {
      borte = true;
      clearInterval(id);
    };
  }, []);

  if (!sporsmal) return null;

  async function svar(ja: boolean) {
    const id = sporsmal!.id;
    setSporsmal(null);
    // Går det ikke (uten dekning), dukker spørsmålet opp igjen.
    await sesongdrift.svarPaHjelp(id, ja).catch(() => {});
  }

  return (
    <View style={[styles.kort, { top: topp, backgroundColor: c.surface, borderColor: c.action }]}>
      <Text style={{ color: c.text, fontSize: 19, fontWeight: "600" }}>{sporsmal.user_name} vil hjelpe deg</Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => void svar(true)}
        style={[styles.knapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.gloveButton }]}
      >
        <Text style={{ color: c.onAction, fontSize: 19, fontWeight: "600" }}>Ja, takk</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => void svar(false)} style={[styles.knapp, { minHeight: size.touchTarget }]}>
        <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>Ikke nå</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  kort: { position: "absolute", left: 12, right: 12, padding: 16, gap: 10, borderWidth: 2, borderRadius: 24 },
  knapp: { alignItems: "center", justifyContent: "center" },
});
