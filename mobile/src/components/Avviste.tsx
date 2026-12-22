// Det serveren avviste fra køen, så ingen tror at noe er lagret når det ikke er det.
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { avviste as lesAvviste, glemAvviste, vedEndring, type Avvist } from "../lib/lager";
import { useTheme } from "../lib/theme";

export function Avviste({ maks = 5 }: { maks?: number }) {
  const { c, radius, size } = useTheme();
  const [avviste, setAvviste] = useState<Avvist[]>([]);
  useEffect(() => {
    const les = () => void lesAvviste().then(setAvviste);
    les();
    return vedEndring(les);
  }, []);
  if (avviste.length === 0) return null;
  return (
    <View style={[styles.kort, { backgroundColor: c.critBg, borderRadius: radius.card }]}>
      <Text style={{ color: c.crit, fontSize: 16, fontWeight: "600" }}>
        {avviste.length === 1 ? "Dette ble ikke lagret" : `${avviste.length} ting ble ikke lagret`}
      </Text>
      {avviste.slice(0, maks).map((a) => (
        <Text key={a.tid + a.hva} style={{ color: c.text, fontSize: 15 }}>
          {a.hva}: {a.melding}
        </Text>
      ))}
      <Text style={{ color: c.text, fontSize: 15 }}>Før det inn på nytt, eller si fra til driftsleder.</Text>
      <Pressable accessibilityRole="button" onPress={() => void glemAvviste().then(() => setAvviste([]))} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
        <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>Skjul</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({ kort: { padding: 16, gap: 4 } });
