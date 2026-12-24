// Lite kart over hele ruta på «Nå», eller over ett sted. Bare til å se på: kartet kan ikke dras, så siden ruller som vanlig.
import { Platform, StyleSheet, View } from "react-native";
import MapView, { Marker, UrlTile } from "react-native-maps";
import type { Rute, Sted } from "../lib/sesongdrift";
import { paaFoto, useTheme } from "../lib/theme";
import { StedPunkter } from "./StedPunkter";
import type { StedPunkt } from "../lib/stedsinfo";
import { medOmrader } from "../lib/omrade";
import { RuteTegning, tegningspunkter } from "./RuteTegning";

const INGEN: Rute["roads"] = [];
const INGEN_PUNKTER: StedPunkt[] = [];

export function RuteKart({ id, siteIds, veier: roads = INGEN, steder, merket = INGEN_PUNKTER, foto }: { id: string; siteIds: string[]; veier?: Rute["roads"]; steder: Sted[]; merket?: StedPunkt[]; foto?: boolean }) {
  const { c, scheme } = useTheme();
  const veier = medOmrader(roads, siteIds, steder);
  const iRuta = steder.filter((s) => siteIds.includes(s.id));
  const punkter = [...iRuta.map((s) => ({ latitude: s.lat, longitude: s.lon })), ...tegningspunkter(veier), ...merket.map((p) => ({ latitude: p.lat, longitude: p.lon }))];
  if (punkter.length === 0) return null;
  const lat = punkter.map((p) => p.latitude);
  const lon = punkter.map((p) => p.longitude);
  const [s, n, v, o] = [Math.min(...lat), Math.max(...lat), Math.min(...lon), Math.max(...lon)];
  // Et flyfoto er bare nyttig så nært at man ser innkjøringen.
  const luft = foto ? 0.0018 : 0.004;
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.ramme}>
      <MapView
        key={`${id}-${!!foto}`}
        style={StyleSheet.absoluteFill}
        initialRegion={{ latitude: (s + n) / 2, longitude: (v + o) / 2, latitudeDelta: (n - s) * 1.4 + luft, longitudeDelta: (o - v) * 1.4 + luft }}
        mapType={Platform.OS === "android" ? "none" : foto ? "hybrid" : "mutedStandard"}
        userInterfaceStyle={scheme}
        scrollEnabled={false}
        zoomEnabled={false}
        rotateEnabled={false}
        pitchEnabled={false}
        showsPointsOfInterests={false}
        toolbarEnabled={false}
      >
        {/* iPhone har Apples eget kart. Android får Kartverket, som ikke krever nøkkel. */}
        {Platform.OS === "android" && (
          <UrlTile urlTemplate="https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png" maximumZ={19} maximumNativeZ={18} tileCacheMaxAge={7 * 24 * 3600} zIndex={-1} />
        )}
        <RuteTegning veier={veier} foto={foto} />
        {iRuta.map((sted) => (
          <Marker key={sted.id} coordinate={{ latitude: sted.lat, longitude: sted.lon }} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
            <View style={[styles.prikk, { backgroundColor: c.action, borderColor: foto ? paaFoto.kant : c.surface }]} />
          </Marker>
        ))}
        <StedPunkter punkter={merket} />
      </MapView>
    </View>
  );
}

const styles = StyleSheet.create({
  ramme: { height: 190, overflow: "hidden" },
  prikk: { width: 16, height: 16, borderRadius: 8, borderWidth: 3 },
});
