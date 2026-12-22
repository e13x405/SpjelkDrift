// Alle steder, som liste eller kart: søk, se et sted, eller kjør dit (også utenom ruta).
// Listen kommer fra mellomlageret til turen, så den virker uten dekning. Nærmeste først når posisjonen er kjent.
import * as Location from "expo-location";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { FlatList, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import MapView, { Marker, UrlTile } from "react-native-maps";
import { DraDit } from "../components/DraDit";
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
  const [somKart, setSomKart] = useState(false);
  const [valgt, setValgt] = useState<string | null>(null);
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

  const valgtSted = liste.find((x) => x.s.id === valgt);
  // Kartet åpner rundt der du står, ellers så alle stedene får plass.
  const midt = () => {
    if (pos) return { latitude: pos.lat, longitude: pos.lon, latitudeDelta: 0.03, longitudeDelta: 0.03 };
    if (steder.length === 0) return { latitude: 63.43, longitude: 10.4, latitudeDelta: 8, longitudeDelta: 8 };
    const lat = steder.map((s) => s.lat);
    const lon = steder.map((s) => s.lon);
    const [n, so, o, v] = [Math.max(...lat), Math.min(...lat), Math.max(...lon), Math.min(...lon)];
    return { latitude: (n + so) / 2, longitude: (o + v) / 2, latitudeDelta: (n - so) * 1.3 + 0.01, longitudeDelta: (o - v) * 1.3 + 0.01 };
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={styles.topp}>
        <Tilbake />
        <Text style={[styles.tittel, { color: c.text }]}>Steder</Text>
        <View style={{ justifyContent: "center" }}>
        <TextInput
          value={sok}
          onChangeText={setSok}
          placeholder="Søk navn, adresse eller kunde"
          placeholderTextColor={c.muted}
          autoCorrect={false}
          clearButtonMode="while-editing"
          style={[styles.sok, { color: c.text, backgroundColor: c.raised, borderRadius: radius.control, minHeight: size.touchTarget }]}
        />
          <View pointerEvents="none" style={{ position: "absolute", left: 12 }}>
            <Ikon navn="sok" farge={c.muted} str={20} />
          </View>
        </View>
        <View style={[styles.velger, { backgroundColor: c.raised, borderRadius: radius.control }]}>
          {([false, true] as const).map((k) => (
            <Pressable
              key={String(k)}
              accessibilityRole="tab"
              accessibilityState={{ selected: somKart === k }}
              onPress={() => setSomKart(k)}
              style={[styles.valg, { borderRadius: radius.control - 3, minHeight: size.touchTarget }, somKart === k && { backgroundColor: c.surface }]}
            >
              <Text style={{ color: c.text, fontSize: 16, fontWeight: somKart === k ? "600" : "400" }}>{k ? "Kart" : "Liste"}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      {somKart ? (
        <View style={{ flex: 1 }}>
          <MapView
            style={StyleSheet.absoluteFill}
            initialRegion={midt()}
            mapType={Platform.OS === "android" ? "none" : "standard"}
            showsUserLocation
            showsPointsOfInterests={false}
            toolbarEnabled={false}
            onPress={(e) => e.nativeEvent.action !== "marker-press" && setValgt(null)}
          >
            <UrlTile urlTemplate="https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png" maximumZ={19} maximumNativeZ={18} shouldReplaceMapContent tileCacheMaxAge={7 * 24 * 3600} zIndex={-1} />
            {liste.map(({ s }) => (
              <Marker
                key={`${s.id}-${s.id === valgt}`}
                coordinate={{ latitude: s.lat, longitude: s.lon }}
                accessibilityLabel={s.name}
                anchor={{ x: 0.5, y: 0.5 }}
                tracksViewChanges={false}
                onPress={() => setValgt(s.id)}
              >
                <View style={styles.treff}>
                  <View style={[styles.stedPrikk, { backgroundColor: s.id === valgt ? c.action : c.surface, borderColor: c.text }, s.id === valgt && styles.stedPrikkValgt]} />
                </View>
              </Marker>
            ))}
          </MapView>
          <Text style={[styles.kreditt, { color: c.text, backgroundColor: c.surface }]}>© Kartverket</Text>
          {valgtSted && (
            <View style={[styles.kort, { backgroundColor: c.surface, borderColor: c.line }]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Åpne ${valgtSted.s.name}`}
                onPress={() => router.push({ pathname: "/sted/[id]", params: { id: valgtSted.s.id } })}
                style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: size.touchTarget }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ color: c.text, fontSize: 19, fontWeight: "600" }} numberOfLines={1}>{valgtSted.s.name}</Text>
                  <Text style={{ color: c.muted, fontSize: 14 }} numberOfLines={1}>
                    {[valgtSted.m !== null ? visAvstand(valgtSted.m) : null, valgtSted.s.address].filter(Boolean).join(" · ") || "Se mer"}
                  </Text>
                </View>
                <Ikon navn="neste" farge={c.muted} str={18} />
              </Pressable>
              <DraDit sted={valgtSted.s} />
            </View>
          )}
        </View>
      ) : <FlatList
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
        renderItem={({ item: { s, m }, index: i }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: "/sted/[id]", params: { id: s.id } })}
            style={({ pressed }) => [
              styles.rad,
              { backgroundColor: pressed ? c.raised : c.surface, borderColor: c.line, minHeight: size.touchTarget + 12 },
              // Én sammenhengende flate med skillelinjer, som andre lister.
              i === 0 ? { borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card } : { borderTopWidth: StyleSheet.hairlineWidth },
              i === liste.length - 1 && { borderBottomLeftRadius: radius.card, borderBottomRightRadius: radius.card },
            ]}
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
      />}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  topp: { paddingHorizontal: 16, paddingTop: 4, gap: 8 },
  innhold: { padding: 16 },
  tittel: { fontSize: 34, fontWeight: "700", letterSpacing: -0.8 },
  sok: { paddingLeft: 40, paddingRight: 12, fontSize: 17 },
  velger: { flexDirection: "row", padding: 3, marginBottom: 4 },
  valg: { flex: 1, alignItems: "center", justifyContent: "center" },
  treff: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
  stedPrikk: { width: 20, height: 20, borderRadius: 10, borderWidth: 3 },
  stedPrikkValgt: { width: 28, height: 28, borderRadius: 14 },
  kreditt: { position: "absolute", top: 6, right: 8, fontSize: 11, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: "hidden" },
  kort: { position: "absolute", left: 12, right: 12, bottom: 12, padding: 14, gap: 10, borderWidth: 1, borderRadius: 24 },
  rad: { paddingHorizontal: 16, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 12 },
});
