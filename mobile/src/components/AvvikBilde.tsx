// Bilde av et avvik på turen: ta bildet, og si hva det er og hvor. Nålen står der bilen er, og sjåføren drar kartet under
// den hvis avviket er et annet sted. Alt er fylt ut på forhånd, så det holder å trykke «Lagre avviket».
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BackHandler, Image, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import MapView, { type MapViewProps } from "react-native-maps";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { meter } from "../lib/sporfilter";
import { stedetHer, tilSted } from "../lib/kjoring";
import type { Ringer } from "../lib/omrade";
import { AVVIKSTYPER, type Avvikstype } from "../lib/sesongdrift";
import { paaFoto, useTheme } from "../lib/theme";
import { Ikon } from "./Ikon";
import { Kamera } from "./Kamera";
import { Knapp } from "./Knapp";

type Punkt = { lat: number; lon: number };
export type AvvikSted = Punkt & { site_id: string; name: string; flater?: Ringer[] };
export type NyttAvviksbilde = { uri: string; at: string; kind: Avvikstype | null; sted: AvvikSted | null; punkt: Punkt | null };

type Props = {
  /** Hvor bilen er. Null uten GPS. */
  pos: (Punkt & { noyaktighet: number }) | null;
  /** Stedet bilen står på. */
  stedet: AvvikSted | null;
  /** Stedene på turen. Bildet kan bare høre til et av dem. */
  steder: AvvikSted[];
  /** Der kartet åpnes uten GPS. */
  reserve: Punkt | null;
  /** Kartet sjåføren har valgt på turen. */
  kart: Pick<MapViewProps, "mapType" | "userInterfaceStyle">;
  kartlag: ReactNode;
  kreditt?: string;
  onLagre: (a: NyttAvviksbilde) => Promise<void>;
  onLukk: () => void;
};

/** Så nær må et sted være for å kunne velges. */
const NAER_M = 300;
/** Mindre enn dette er ikke at sjåføren har flyttet kartet. */
const FLYTTET_M = 2;
/** Omtrent så mye av kartet vises (grader). Nært nok til å treffe en kantstein. */
const UTSNITT = 0.0013;

export function AvvikBilde({ pos, stedet, steder, reserve, kart, kartlag, kreditt, onLagre, onLukk }: Props) {
  const { c, flis, radius, size, scheme } = useTheme();
  const inn = useSafeAreaInsets();
  const kartRef = useRef<MapView>(null);
  // Alt om stedet låses når bildet tas, så det ikke skifter om bilen ruller videre før det er lagret.
  const [tatt, setTatt] = useState<{ uri: string; at: string; start: Punkt | null; svak: boolean; stedet: AvvikSted | null } | null>(null);
  const [flyttet, setFlyttet] = useState<Punkt | null>(null);
  const [sted, setSted] = useState<AvvikSted | null>(null);
  const [velgerSted, setVelgerSted] = useState(false);
  const [kind, setKind] = useState<Avvikstype | null>(null);
  const [stort, setStort] = useState(false);
  const [lagrer, setLagrer] = useState(false);

  function paNytt() {
    setTatt(null);
    setStort(false);
    setVelgerSted(false);
  }

  const tilbake = useRef(() => {});
  tilbake.current = () => (stort ? setStort(false) : velgerSted ? setVelgerSted(false) : tatt ? paNytt() : onLukk());
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const s = BackHandler.addEventListener("hardwareBackPress", () => {
      tilbake.current();
      return true;
    });
    return () => s.remove();
  }, []);

  if (!tatt)
    return (
      <View accessibilityViewIsModal style={StyleSheet.absoluteFill}>
        <Kamera
          tittel="Bilde av avvik"
          undertekst={stedet?.name ?? "Du velger stedet etterpå"}
          onAvbryt={onLukk}
          onBilde={(uri) => {
            setTatt({ uri, at: new Date().toISOString(), start: pos && { lat: pos.lat, lon: pos.lon }, svak: !!pos && pos.noyaktighet > 25, stedet });
            setSted(stedet);
            setFlyttet(null);
          }}
        />
      </View>
    );

  const start = tatt.start ?? reserve;
  const punkt = flyttet ?? tatt.start;
  const naere = punkt
    ? steder
        .map((s) => ({ s, m: tilSted(punkt, s) }))
        .filter((x) => x.m <= NAER_M)
        .sort((a, b) => a.m - b.m)
        .slice(0, 3)
        .map((x) => x.s)
    : [];

  function kartetFlyttet(p: Punkt) {
    if (start && meter(p, flyttet ?? start) < FLYTTET_M) return;
    setFlyttet(p);
    // Bildet følger nålen, så det aldri blir hengende på en annen kunde enn der nålen står.
    setSted(stedetHer(p, steder) ?? null);
  }
  function tilBilen() {
    if (!start || !tatt) return;
    kartRef.current?.animateToRegion({ latitude: start.lat, longitude: start.lon, latitudeDelta: UTSNITT, longitudeDelta: UTSNITT }, 300);
    setFlyttet(null);
    setSted(tatt.stedet);
  }

  async function lagre() {
    if (lagrer || !tatt) return;
    setLagrer(true);
    try {
      await onLagre({ uri: tatt.uri, at: tatt.at, kind, sted, punkt });
    } catch {
      setLagrer(false);
    }
  }

  const flate = { backgroundColor: c.surface, borderColor: c.line, borderWidth: StyleSheet.hairlineWidth };
  const hint = !tatt.start && !flyttet ? "Fant ikke posisjonen. Dra kartet til avviket" : tatt.svak && !flyttet ? "Svak GPS. Dra kartet til avviket" : !flyttet ? "Dra kartet hvis avviket er et annet sted" : null;
  const valgrad = (s: AvvikSted | null) => {
    const valgt = s?.site_id === sted?.site_id;
    return (
      <Pressable
        key={s?.site_id ?? "underveis"}
        accessibilityRole="radio"
        accessibilityState={{ selected: valgt }}
        onPress={() => {
          setSted(s);
          setVelgerSted(false);
        }}
        style={[styles.stedrad, { borderRadius: radius.control, minHeight: size.primaryButton, backgroundColor: valgt ? c.accentBg : c.raised }]}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ color: c.text, fontSize: 17, fontWeight: valgt ? "600" : "400" }} numberOfLines={1}>{s?.name ?? "Ikke på et sted"}</Text>
          {!s && <Text style={{ color: c.muted, fontSize: 14 }}>Bare for bedriften, ikke for kunden</Text>}
        </View>
        {valgt && <Ikon navn="hake" farge={c.text} str={18} />}
      </Pressable>
    );
  };

  return (
    <View accessibilityViewIsModal style={[StyleSheet.absoluteFill, { backgroundColor: c.surface }]}>
      <View style={{ flex: 1 }}>
        <MapView
          ref={kartRef}
          style={StyleSheet.absoluteFill}
          initialRegion={start ? { latitude: start.lat, longitude: start.lon, latitudeDelta: UTSNITT, longitudeDelta: UTSNITT } : { latitude: 63.43, longitude: 10.4, latitudeDelta: 8, longitudeDelta: 8 }}
          {...kart}
          rotateEnabled={false}
          pitchEnabled={false}
          showsCompass={false}
          showsPointsOfInterests={false}
          toolbarEnabled={false}
          onRegionChangeComplete={(r) => kartetFlyttet({ lat: r.latitude, lon: r.longitude })}
        >
          {kartlag}
        </MapView>
        {/* Nålen står stille midt i kartet. Prikken er punktet. */}
        <View pointerEvents="none" style={styles.nal}>
          <Text style={[styles.nalTekst, { color: c.text, backgroundColor: c.surface, borderColor: c.line }]}>Avviket er her</Text>
          <View style={[styles.nalPinne, { backgroundColor: c.surface }]} />
          <View style={[styles.nalFot, { backgroundColor: flis.rod, borderColor: paaFoto.kant }]} />
        </View>
        <Pressable
          accessibilityRole="imagebutton"
          accessibilityLabel="Vis bildet stort"
          onPress={() => setStort(true)}
          style={[styles.liten, { top: inn.top + 8, borderColor: paaFoto.kant, borderRadius: radius.control, backgroundColor: c.raised }]}
        >
          <Image source={{ uri: tatt.uri }} style={StyleSheet.absoluteFill} />
        </Pressable>
        <View style={[styles.stripe, flate, { top: inn.top + 8, borderRadius: radius.card }]}>
          <Pressable accessibilityRole="button" accessibilityLabel="Avbryt" onPress={onLukk} style={[styles.ikonknapp, { width: size.touchTarget, height: size.touchTarget }]}>
            <Ikon navn="kryss" farge={c.text} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Ta bildet på nytt" onPress={paNytt} style={[styles.ikonknapp, { width: size.touchTarget, height: size.touchTarget }]}>
            <Ikon navn="kamera" farge={c.text} />
          </Pressable>
          {!!flyttet && !!tatt.start && (
            <Pressable accessibilityRole="button" accessibilityLabel="Sett nålen der bilen var" onPress={tilBilen} style={[styles.ikonknapp, { width: size.touchTarget, height: size.touchTarget }]}>
              <Ikon navn="folg" farge={c.text} />
            </Pressable>
          )}
        </View>
        <View pointerEvents="none" style={styles.fot}>
          {!!hint && <Text style={[styles.hint, { color: c.text, backgroundColor: c.surface }]}>{hint}</Text>}
          {!!kreditt && <Text style={[styles.kreditt, { color: c.text, backgroundColor: c.surface }]}>{kreditt}</Text>}
        </View>
      </View>

      <View style={[styles.ark, { backgroundColor: c.surface, borderTopColor: c.line, paddingBottom: Math.max(inn.bottom, 12) + 8 }]}>
        {velgerSted ? (
          <>
            <Text style={[styles.tittel, { color: c.text }]}>Hvor hører det til?</Text>
            {naere.map(valgrad)}
            {valgrad(null)}
          </>
        ) : (
          <>
            <Text accessibilityRole="header" style={[styles.tittel, { color: c.text }]}>Hva er avviket?</Text>
            <View style={styles.typer}>
              {AVVIKSTYPER.map((t) => {
                const valgt = kind === t.verdi;
                return (
                  <Pressable
                    key={t.verdi}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: valgt }}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => {});
                      setKind(valgt ? null : t.verdi);
                    }}
                    style={[styles.type, { borderRadius: radius.control, minHeight: size.primaryButton, backgroundColor: valgt ? c.accentBg : c.raised }]}
                  >
                    {valgt && <Ikon navn="hake" farge={c.text} str={18} />}
                    <Text style={{ color: c.text, fontSize: 17, fontWeight: valgt ? "600" : "400" }}>{t.navn}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Hører til ${sted?.name ?? "ikke på et sted"}${naere.length > 0 ? ". Trykk for å bytte" : ""}`}
              disabled={naere.length === 0}
              onPress={() => setVelgerSted(true)}
              style={[styles.sted, { minHeight: size.touchTarget }]}
            >
              <Ikon navn="sted" farge={c.muted} str={22} />
              <Text style={{ flex: 1, color: c.text, fontSize: 17 }} numberOfLines={1}>{sted?.name ?? "Ikke på et sted"}</Text>
              {naere.length > 0 && <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>Bytt</Text>}
            </Pressable>
            <Knapp tekst="Lagre avviket" onPress={() => void lagre()} opptatt={lagrer} />
          </>
        )}
      </View>

      {stort && (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: scheme === "dark" ? c.bg : c.text }]}>
          <Image source={{ uri: tatt.uri }} resizeMode="contain" style={{ flex: 1 }} />
          <View style={[styles.storRad, { backgroundColor: c.surface, paddingBottom: Math.max(inn.bottom, 12) + 8 }]}>
            <View style={{ flex: 1 }}>
              <Knapp variant="sekundar" ikon="kamera" tekst="Ta på nytt" onPress={paNytt} />
            </View>
            <View style={{ flex: 1 }}>
              <Knapp variant="sekundar" ikon="hake" tekst="Bruk bildet" onPress={() => setStort(false)} />
            </View>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // Prikken er 22 høy, og midten av den skal stå midt i kartet.
  nal: { position: "absolute", left: 0, right: 0, bottom: "50%", marginBottom: -11, alignItems: "center" },
  nalTekst: { fontSize: 15, fontWeight: "600", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  nalPinne: { width: 3, height: 10 },
  nalFot: { width: 22, height: 22, borderRadius: 11, borderWidth: 3.5 },
  liten: { borderCurve: "continuous", position: "absolute", left: 12, width: 78, height: 104, borderWidth: 2.5, overflow: "hidden" },
  stripe: { borderCurve: "continuous", position: "absolute", right: 12, overflow: "hidden" },
  ikonknapp: { alignItems: "center", justifyContent: "center" },
  fot: { position: "absolute", left: 8, right: 8, bottom: 8, alignItems: "center", gap: 6 },
  hint: { fontSize: 15, fontWeight: "500", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, overflow: "hidden" },
  kreditt: { alignSelf: "flex-start", fontSize: 11, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: "hidden" },
  ark: { paddingHorizontal: 20, paddingTop: 16, gap: 10, borderTopWidth: StyleSheet.hairlineWidth },
  tittel: { fontSize: 22, fontWeight: "700", letterSpacing: -0.4 },
  typer: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  type: { borderCurve: "continuous", flexGrow: 1, flexBasis: "45%", flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center" },
  sted: { flexDirection: "row", alignItems: "center", gap: 10 },
  stedrad: { borderCurve: "continuous", flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingVertical: 6 },
  storRad: { flexDirection: "row", gap: 10, paddingHorizontal: 20, paddingTop: 14 },
});
