// Et stillestående bilde av en rute: Kartverkets fliser og streken oppå. Lett nok til å vises for mange ruter samtidig,
// og flisene ligger igjen i telefonens mellomlager, så de vises også uten dekning når de er sett før.
import { memo, useEffect, useMemo, useRef } from "react";
import { Animated, Easing, Image, StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { medOmrader } from "../lib/omrade";
import { fliser, iBildet, type Utsnitt } from "../lib/rutebilde";
import type { Rute, Sted } from "../lib/sesongdrift";
import { useTheme } from "../lib/theme";
import type { P } from "../lib/vei";
import { tegningspunkter } from "./RuteTegning";

const Strek = Animated.createAnimatedComponent(Path);
const FLIS = (z: number, x: number, y: number) => `https://cache.kartverket.no/v1/wmts/1.0.0/topograatone/default/webmercator/${z}/${y}/${x}.png`;

/** Alt bildet skal få med: stedene og det som er tegnet i ruten. */
export function rutepunkter(rute: Rute, steder: Sted[]): P[] {
  const iRuten = rute.site_ids.flatMap((id) => steder.find((s) => s.id === id) ?? []);
  return [...iRuten.map((s) => ({ lat: s.lat, lon: s.lon })), ...tegningspunkter(medOmrader(rute.roads, rute.site_ids, steder)).map((p) => ({ lat: p.latitude, lon: p.longitude }))];
}

type Props = {
  rute: Rute;
  steder: Sted[];
  utsnitt: Utsnitt;
  /** Hvor langt fra midten bildet går til hver side. */
  dekk: { venstre: number; hoyre: number; opp: number; ned: number };
  strek?: number;
  /** Tegner streken fram etter så mange millisekunder. Uten er den ferdig tegnet. */
  tegnEtter?: number;
};

/** Legges i en ramme som er 0 stor og står midt i bildet. */
export const RuteBilde = memo(function RuteBilde({ rute, steder, utsnitt: u, dekk, strek = 5, tegnEtter }: Props) {
  const { c, scheme } = useTheme();
  const tegnet = useRef(new Animated.Value(tegnEtter == null ? 1 : 0)).current;
  useEffect(() => {
    if (tegnEtter == null) return;
    const a = Animated.timing(tegnet, { toValue: 1, duration: 1000, delay: tegnEtter, easing: Easing.inOut(Easing.cubic), useNativeDriver: false });
    a.start();
    return () => a.stop();
  }, []);
  const flis = useMemo(() => fliser(u, dekk), [u, dekk.venstre, dekk.hoyre, dekk.opp, dekk.ned]);
  const { linjer, flater, prikker, lengst } = useMemo(() => {
    let lengst = 1;
    const sti = (p: number[][]) => {
      const q = p.map(([lon, lat]) => iBildet(u, { lat, lon }));
      lengst = Math.max(lengst, q.reduce((m, [x, y], i) => (i ? m + Math.hypot(x - q[i - 1][0], y - q[i - 1][1]) : 0), 0));
      return `M${q.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}`;
    };
    const former = medOmrader(rute.roads, rute.site_ids, steder).filter((v) => v.kind !== "transport").map((v) => v.geometry as { type?: string; coordinates?: unknown });
    const linjer = former.flatMap((g) => (g.type === "LineString" ? [g.coordinates as number[][]] : g.type === "MultiLineString" ? (g.coordinates as number[][][]) : [])).map(sti).join("");
    const flater = former.flatMap((g) => (g.type === "Polygon" ? [g.coordinates as number[][][]] : g.type === "MultiPolygon" ? (g.coordinates as number[][][][]) : [])).flatMap((f) => f.map((ring) => `${sti(ring)}Z`)).join("");
    const prikker = rute.site_ids
      .flatMap((id) => steder.find((s) => s.id === id) ?? [])
      .map((s) => iBildet(u, s))
      .map(([x, y]) => `M${x.toFixed(1)} ${y.toFixed(1)}h.1`)
      .join("");
    return { linjer, flater, prikker, lengst };
  }, [rute, steder, u]);
  const [b, h] = [dekk.venstre + dekk.hoyre, dekk.opp + dekk.ned];
  const linje = { d: linjer, fill: "none", strokeLinecap: "round" as const, strokeLinejoin: "round" as const, strokeDasharray: [lengst, lengst], strokeDashoffset: tegnet.interpolate({ inputRange: [0, 1], outputRange: [lengst, 0] }) };
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.midt}>
      {/* Kartet dempes, så ruten er det tydeligste. I mørk modus slipper den mørke bunnen gjennom, så det ikke blender. */}
      <View style={{ opacity: scheme === "dark" ? 0.3 : 0.55 }}>
        {flis.map((f) => (
          <Image key={`${f.z}/${f.x}/${f.y}`} source={{ uri: FLIS(f.z, f.x, f.y) }} fadeDuration={0} style={{ position: "absolute", left: f.venstre, top: f.topp, width: f.str + 0.5, height: f.str + 0.5 }} />
        ))}
      </View>
      <Svg width={b} height={h} viewBox={`${-dekk.venstre} ${-dekk.opp} ${b} ${h}`} style={{ position: "absolute", left: -dekk.venstre, top: -dekk.opp }}>
        {!!flater && <Path d={flater} fill={c.ok} fillOpacity={0.25} fillRule="evenodd" stroke={c.ok} strokeWidth={strek * 0.5} />}
        {!!linjer && <Strek {...linje} stroke={c.surface} strokeWidth={strek + 4} />}
        {!!linjer && <Strek {...linje} stroke={c.ok} strokeWidth={strek} />}
        {!!prikker && <Path d={prikker} stroke={c.ok} strokeWidth={strek + 6} strokeLinecap="round" />}
        {!!prikker && <Path d={prikker} stroke={c.surface} strokeWidth={strek + 1} strokeLinecap="round" />}
      </Svg>
    </View>
  );
});

const styles = StyleSheet.create({ midt: { position: "absolute", width: 0, height: 0 } });
