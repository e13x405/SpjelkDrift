// Bildet på valget av jobb: traktoren brøyter eller strør et par sekunder og ruller så til ro, så siden ikke blir masete.
// Bare bakken og snøen beveger seg, og alt går på telefonens egen animasjonstråd, så det ikke hakker.
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { useTheme } from "../lib/theme";
import { useRolig } from "../lib/useRolig";
import { Traktor } from "./Traktor";

/** Flaten bildet er tegnet på. */
const B = 361;
const H = 215;
/** Delen som vises: traktoren og redskapet. Den skaleres til å dekke plassen, så litt av kantene kan falle utenfor. */
const UTSNITT = { plog: 104, stroer: 112, y: 33, b: 214, h: 150 };
/** Så langt bakken går før den gjentar seg. */
const PERIODE = 420;
/** Så lenge traktoren kjører før den står stille (ms). */
const TID = 3200;

/** Tilfeldig, men likt hver gang, så bildet ser likt ut. */
function tilfeldig(fro: number) {
  return () => (fro = (fro * 16807) % 2147483647) / 2147483647;
}
/** Tegner det samme to ganger etter hverandre, så bakken kan gli uten skjøt. */
const toGanger = (f: (forskyv: number) => string) => f(0) + f(PERIODE);

const r = tilfeldig(7);
/** Korte streker langs veien: spor i snøen, snørester eller is. */
const streker = (n: number, y0: number, y1: number, l: number) => {
  const s = Array.from({ length: n }, () => [r() * PERIODE, y0 + r() * (y1 - y0), l * (0.3 + r())]);
  return toGanger((dx) => s.map(([x, y, b]) => `M${(x + dx).toFixed(1)} ${y.toFixed(1)}h${b.toFixed(1)}`).join(""));
};
const korn = (n: number) => {
  const s = Array.from({ length: n }, () => [r() * PERIODE, 46 + r() * 123]);
  return toGanger((dx) => s.map(([x, y]) => `M${(x + dx).toFixed(1)} ${y.toFixed(1)}h.1`).join(""));
};
/** Ujevn kant på snøen langs veien. `h` er negativ når kanten vender oppover. */
const kant = (y: number, h: number) => {
  const n = 42;
  const steg = PERIODE / n;
  const v = Array.from({ length: n }, r);
  let d = `M0 ${y}`;
  for (let i = 0; i < n * 2; i++) d += `Q${(i * steg + 2.5).toFixed(1)} ${(y + h * (0.6 + 0.8 * v[i % n])).toFixed(1)} ${((i + 1) * steg).toFixed(1)} ${(y + h * (0.35 + 0.3 * v[(i + 1) % n])).toFixed(1)}`;
  return `${d}V${y}Z`;
};
const stikkfot = [[40, 22], [180, 22], [320, 22], [100, 199], [240, 199], [380, 199]];
const stikker = toGanger((dx) => stikkfot.map(([x, y]) => `M${x + dx} ${y}l5 -11`).join(""));
const stikkskygger = toGanger((dx) => stikkfot.map(([x, y]) => `M${x + dx} ${y}l17 7`).join(""));
const D = {
  rester: streker(26, 64, 152, 60),
  is: streker(24, 50, 166, 70),
  brem: kant(153, 17),
  bremLys: kant(153, 11),
  kantOppe: kant(61, 4),
  grus: korn(200),
  grusMork: korn(130),
};

/** Det som virvler: snø langs skjæret, eller grus fra strøeren. Gir start og slutt for hver bit. */
const biter = (plog: boolean) =>
  Array.from({ length: plog ? 20 : 18 }, () => {
    const [a, b, e] = [r(), r(), r()];
    if (plog) return { fase: a, x0: 302 + e * 5, y0: 62, x1: 288 + e * 10, y1: 164, str: 4 + b * 6, skygge: a < 0.3 };
    const v = (e - 0.5) * 2.3;
    return { fase: a, x0: 149, y0: 108, x1: 149 - Math.cos(v) * 58, y1: 108 + Math.sin(v) * 66, str: 2.2 + b * 1.4, skygge: b > 0.5 };
  });
const BITER = { plog: biter(true), stroer: biter(false) };

function Bit({ b, t, k, farge }: { b: (typeof BITER)["plog"][number]; t: Animated.Value; k: number; farge: string }) {
  // Hver bit er et annet sted i løpet. Den hopper tilbake til start når den er framme.
  const hopp = Math.min(Math.max(1 - b.fase, 0.01), 0.98);
  const spor = (a: number, z: number) =>
    t.interpolate({ inputRange: [0, hopp, hopp + 0.001, 1], outputRange: [a + (z - a) * (1 - hopp), z, a, a + (z - a) * (1 - hopp)].map((v) => v * k) });
  return (
    <Animated.View
      style={{ position: "absolute", width: b.str * k, height: b.str * k, marginLeft: (-b.str * k) / 2, marginTop: (-b.str * k) / 2, borderRadius: b.str * k, backgroundColor: farge, transform: [{ translateX: spor(b.x0, b.x1) }, { translateY: spor(b.y0, b.y1) }] }}
    />
  );
}

export const JobbBilde = memo(function JobbBilde({ redskap }: { redskap: "plog" | "stroer" }) {
  const { scene: s } = useTheme();
  const rolig = useRolig();
  const [flate, setFlate] = useState({ w: 0, h: 0 });
  const bakke = useRef(new Animated.Value(0)).current;
  const virvel = useRef(new Animated.Value(0)).current;
  const plog = redskap === "plog";
  useEffect(() => {
    if (rolig) return;
    const runde = plog ? 1200 : 520;
    const a = Animated.parallel([
      Animated.timing(bakke, { toValue: 1, duration: TID, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.loop(Animated.timing(virvel, { toValue: 1, duration: runde, easing: Easing.linear, useNativeDriver: true }), { iterations: Math.ceil(TID / runde) }),
    ]);
    a.start();
    return () => a.stop();
  }, [rolig, plog]);
  const k = Math.max(flate.w / UTSNITT.b, flate.h / UTSNITT.h);
  const fast = { width: B * k, height: H * k, viewBox: `0 0 ${B} ${H}`, style: StyleSheet.absoluteFill };
  const lang = { width: PERIODE * 2 * k, height: H * k, viewBox: `0 0 ${PERIODE * 2} ${H}` };
  const glir = useMemo(() => [StyleSheet.absoluteFill, { transform: [{ translateX: bakke.interpolate({ inputRange: [0, 1], outputRange: [0, -PERIODE * 0.55 * k] }) }] }], [k]);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      onLayout={(e) => setFlate({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
      style={{ flex: 1, overflow: "hidden", backgroundColor: s.snoBunn }}
    >
      {k > 0 && (
        <View style={{ position: "absolute", width: B * k, height: H * k, left: (flate.w - UTSNITT.b * k) / 2 - UTSNITT[redskap] * k, top: (flate.h - UTSNITT.h * k) / 2 - UTSNITT.y * k }}>
          <Svg {...fast}>
            <Rect y={42} width={B} height={131} fill={plog ? s.sno : s.vei} />
            {plog && <Rect y={61} width={B} height={94} fill={s.vei} />}
            <Path d={plog ? "M0 73H361M0 143H361" : "M0 74H361M0 141H361"} stroke={s.hjulspor} strokeWidth={plog ? 13 : 15} />
          </Svg>
          <Animated.View style={glir}>
            <Svg {...lang}>
              <Path d={stikkskygger} stroke={s.snoSkygge} strokeWidth={3} strokeLinecap="round" />
              <Path d={stikker} stroke={s.plog} strokeWidth={3} strokeLinecap="round" />
              {plog ? (
                <>
                  <Path d={D.rester} stroke={s.sno} strokeWidth={1.8} strokeLinecap="round" opacity={0.28} />
                  <Path d={D.brem} fill={s.snoSkygge} />
                  <Path d={D.bremLys} fill={s.sno} />
                  <Path d={D.kantOppe} fill={s.sno} />
                </>
              ) : (
                <>
                  <Path d={D.grus} stroke={s.grus} strokeWidth={2.4} strokeLinecap="round" />
                  <Path d={D.grusMork} stroke={s.grusMork} strokeWidth={2.2} strokeLinecap="round" />
                </>
              )}
            </Svg>
          </Animated.View>
          {/* Foran traktoren er snøen urørt og veien ustrødd. */}
          <Svg {...fast}>
            {plog ? (
              <Path d="M300 58Q292 107 284 156V173H361V42H300Z" fill={s.sno} />
            ) : (
              <>
                <Path d="M92 42Q126 70 146 104V112Q126 146 92 173H361V42Z" fill={s.vei} />
                <Path d="M112 66.5H361V81.5H129ZM129 133.5H361V148.5H112Z" fill={s.hjulspor} />
              </>
            )}
          </Svg>
          {!plog && (
            <Animated.View style={glir}>
              <Svg {...lang}>
                <Path d={D.is} stroke={s.is} strokeWidth={1.8} strokeLinecap="round" opacity={0.3} />
              </Svg>
            </Animated.View>
          )}
          {/* Det som virvler, blir borte når farten går ned. */}
          <Animated.View style={[StyleSheet.absoluteFill, { opacity: bakke.interpolate({ inputRange: [0, 0.75, 0.97], outputRange: [1, 1, 0], extrapolate: "clamp" }) }]}>
            {BITER[redskap].map((b, i) => (
              <Bit key={i} b={b} t={virvel} k={k} farge={plog ? (b.skygge ? s.snoSkygge : s.sno) : b.skygge ? s.grusMork : s.grus} />
            ))}
          </Animated.View>
          <View style={{ position: "absolute", left: ((plog ? 198 : 240) - 100) * k, top: (108 - 50) * k }}>
            <Traktor redskap={redskap} str={k} />
          </View>
        </View>
      )}
    </View>
  );
});
