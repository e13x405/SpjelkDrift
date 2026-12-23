// Plussknappen på kartet: ett trykk på hva det er, så er det lagret der bilen sto. Forklaring kan lederen skrive på web.
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PUNKTTYPER, type PunktType } from "../lib/stedsinfo";
import { useTheme } from "../lib/theme";
import { Ikon } from "./Ikon";
import { PunktIkon } from "./StedPunkter";

export function MerkPunkt({ stedNavn, svakGps, onVelg, onNyttSted, onAvbryt }: { stedNavn: string; svakGps: boolean; onVelg: (k: PunktType) => void; onNyttSted: () => void; onAvbryt: () => void }) {
  const { c, radius, size } = useTheme();
  const inn = useSafeAreaInsets();
  return (
    <View style={[styles.kort, { top: inn.top + 8, backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.sheet }]}>
      <View>
        <Text style={[styles.tittel, { color: c.text }]}>Hva er her?</Text>
        <Text style={{ color: c.muted, fontSize: 15 }} numberOfLines={1}>Merkes på {stedNavn}, der bilen står</Text>
      </View>
      {svakGps && <Text style={{ color: c.warn, fontSize: 15, fontWeight: "600" }}>Svak GPS, så punktet kan havne litt feil.</Text>}
      <View style={styles.valg}>
        {PUNKTTYPER.map((t) => (
          <Pressable
            key={t.verdi}
            accessibilityRole="button"
            accessibilityLabel={`Merk ${t.navn}`}
            onPress={() => onVelg(t.verdi)}
            style={({ pressed }) => [styles.knapp, { backgroundColor: c.raised, borderCurve: "continuous", borderRadius: radius.control, minHeight: size.glove, opacity: pressed ? 0.7 : 1 }]}
          >
            <PunktIkon punkt={{ kind: t.verdi }} str={36} />
            <Text style={{ color: c.text, fontSize: 16, fontWeight: "500", flexShrink: 1 }}>{t.navn}</Text>
          </Pressable>
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Lagre et nytt sted her"
          onPress={onNyttSted}
          style={({ pressed }) => [styles.knapp, { backgroundColor: c.raised, borderCurve: "continuous", borderRadius: radius.control, minHeight: size.glove, opacity: pressed ? 0.7 : 1 }]}
        >
          <View style={styles.ikon}>
            <Ikon navn="sted" farge={c.text} str={26} />
          </View>
          <Text style={{ color: c.text, fontSize: 16, fontWeight: "500", flexShrink: 1 }}>Nytt sted</Text>
        </Pressable>
      </View>
      <Pressable accessibilityRole="button" onPress={onAvbryt} style={[styles.avbryt, { minHeight: size.touchTarget }]}>
        <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>Avbryt</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  kort: { position: "absolute", left: 12, right: 12, padding: 16, gap: 12, borderWidth: StyleSheet.hairlineWidth },
  tittel: { fontSize: 20, fontWeight: "600" },
  valg: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  knapp: { flexGrow: 1, flexBasis: "45%", flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 10 },
  ikon: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  avbryt: { alignItems: "center", justifyContent: "center" },
});
