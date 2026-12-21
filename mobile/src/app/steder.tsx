// Steder utenfor tur: søk og se et sted (adresse, merknad, objekter, åpne oppgaver) uten å starte en tur.
// Listen kommer fra mellomlageret til turen, så den virker uten dekning. Nærmeste først når posisjonen er kjent.
import * as Location from "expo-location";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ikon } from "../components/Ikon";
import { useTheme } from "../lib/theme";
import { useTur } from "../lib/tur";
import { Tilbake } from "../components/Tilbake";
import { Tom } from "../components/Liste";

type Pos = { lat: number; lon: number };

// Avstand i meter (haversine), godt nok til å sortere.
function avstand(a: Pos, b: Pos) {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r;
  const dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

const visAvstand = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0).replace(".", ",")} km`);

export default function Steder() {
  const { c, radius, size } = useTheme();
  const { steder, oppfrisk } = useTur();
  const [henter, setHenter] = useState(false);
  async function hentPaNytt() {
    setHenter(true);
    await oppfrisk();
    setHenter(false);
  }
  const [sok, setSok] = useState("");
  const [pos, setPos] = useState<Pos | null>(null);

  // Spør ikke om tillatelse her: bruker bare posisjonen hvis appen allerede har lov (fra turen).
  useEffect(() => {
    (async () => {
      const { granted } = await Location.getForegroundPermissionsAsync();
      if (!granted) return;
      const p = await Location.getLastKnownPositionAsync();
      if (p) setPos({ lat: p.coords.latitude, lon: p.coords.longitude });
    })().catch(() => {});
  }, []);

  const ord = sok.toLocaleLowerCase("nb").split(/\s+/).filter(Boolean);
  const liste = steder
    .filter((s) => {
      const tekst = [s.name, s.address, s.customer_name].filter(Boolean).join(" ").toLocaleLowerCase("nb");
      return ord.every((o) => tekst.includes(o));
    })
    .map((s) => ({ s, m: pos ? avstand(pos, { lat: s.lat, lon: s.lon }) : null }))
    .sort((a, b) => (a.m !== null && b.m !== null ? a.m - b.m : a.s.name.localeCompare(b.s.name, "nb")));

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={styles.topp}>
        <Tilbake />
        <Text style={[styles.tittel, { color: c.text }]}>Steder</Text>
        <TextInput
          value={sok}
          onChangeText={setSok}
          placeholder="Søk navn, adresse eller kunde"
          placeholderTextColor={c.muted}
          autoCorrect={false}
          clearButtonMode="while-editing"
          style={[styles.sok, { color: c.text, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget }]}
        />
      </View>
      <FlatList
        data={liste}
        refreshing={henter}
        onRefresh={() => void hentPaNytt()}
        keyExtractor={(x) => x.s.id}
        contentContainerStyle={styles.innhold}
        ListEmptyComponent={
          steder.length === 0 ? (
            <Tom ikon="sted" tittel="Ingen steder ennå" tekst="Steder legges inn av driftsleder på web. Har de allerede gjort det, trekk ned for å hente på nytt med dekning." />
          ) : (
            <Text style={{ color: c.muted, fontSize: 16 }}>Ingen treff.</Text>
          )
        }
        renderItem={({ item: { s, m } }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: "/sted/[id]", params: { id: s.id } })}
            style={[styles.rad, { backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.card, minHeight: size.touchTarget }]}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>{s.name}</Text>
              {(s.address || s.customer_name) && (
                <Text style={{ color: c.muted, fontSize: 14 }}>{[s.address, s.customer_name].filter(Boolean).join(" · ")}</Text>
              )}
            </View>
            {m !== null && <Text style={{ color: c.muted, fontSize: 14 }}>{visAvstand(m)}</Text>}
            <Ikon navn="neste" farge={c.muted} str={18} />
          </Pressable>
        )}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  topp: { paddingHorizontal: 16, paddingTop: 4, gap: 8 },
  innhold: { padding: 16, gap: 8 },
  tittel: { fontSize: 24, fontWeight: "600", letterSpacing: -0.3 },
  sok: { borderWidth: 1, paddingHorizontal: 16, fontSize: 17 },
  rad: { borderWidth: 1, padding: 14, flexDirection: "row", alignItems: "center", gap: 12 },
});
