// Starten av turen, ett spørsmål om gangen: «Hva skal du gjøre?» og «Hvilken rute?». Trykket på ruten starter turen.
// På dagens første tur kjører traktoren fram den neste siden. Ellers glir den rett inn, så det går fort og ikke blir
// masete. Bildet av ruten vokser til det blir kartet under. Alt ligger oppå kartet, som i mellomtiden har funnet ruten og bilen.
import * as Haptics from "expo-haptics";
import { memo, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Animated, BackHandler, Easing, FlatList, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { lesNokkel, skrivMellomlager } from "../lib/lager";
import { AKTIVITETER, type Aktivitet, type Rute } from "../lib/sesongdrift";
import { utsnitt } from "../lib/rutebilde";
import { useTheme } from "../lib/theme";
import { useTur } from "../lib/tur";
import { omRuten, tildeling, type useStart } from "../lib/useStart";
import { useRolig } from "../lib/useRolig";
import { Ikon } from "./Ikon";
import { JobbBilde } from "./JobbBilde";
import { RuteBilde, rutepunkter } from "./RuteBilde";
import { Tilbake } from "./Tilbake";
import { Traktor } from "./Traktor";

type Ramme = { x: number; y: number; w: number; h: number };
type Overgang = "plog" | "stroer" | null;

type Props = {
  valg: ReturnType<typeof useStart>;
  /** Øverst på «Start tur», der siden vokser fram fra. */
  fraY: number;
  onLukk: () => void;
};

/** Dagen traktoren sist kjørte over skjermen. */
const TRAKTOR_VIST = "start_traktor_vist";
const KANT = 16;
const MELLOM = 12;
/** Skjæret står litt på skrå. Siden som skyves bort, klippes i samme vinkel. */
const PLOG_VINKEL = (Math.atan(14 / 94) * 180) / Math.PI;
const ANDRE = AKTIVITETER.filter((a) => a.verdi !== "broyting" && a.verdi !== "stroing");

export function StartFlyt({ valg, fraY, onLukk }: Props) {
  const { c, radius, size } = useTheme();
  const inn = useSafeAreaInsets();
  const { width: W, height: H } = useWindowDimensions();
  const rolig = useRolig();
  const { ruter, steder, aktivitet, velgAktivitet } = useTur();
  const { rute: forvalgt, setValgtRute, dineRuter, sorterteRuter, sistRute, startTur } = valg;
  const [side, setSide] = useState<"jobb" | "rute">("jobb");
  /** Rutene tegnes først når jobben er valgt, så streken går fram mens siden kommer til syne. */
  const [visRuter, setVisRuter] = useState(false);
  const [overgang, setOvergang] = useState<Overgang>(null);
  const [voks, setVoks] = useState<{ rute: Rute; fra: Ramme } | null>(null);
  const [sok, setSok] = useState("");
  const traktorVist = useRef(true);
  useEffect(() => {
    void lesNokkel<string>(TRAKTOR_VIST).then((dag) => (traktorVist.current = dag === new Date().toDateString())).catch(() => {});
  }, []);
  // Ett trykk om gangen, også mens siden er på vei.
  const opptatt = useRef(true);

  const apen = useRef(new Animated.Value(0)).current;
  const skjov = useRef(new Animated.Value(0)).current;
  const til = useRef(new Animated.Value(0)).current;
  const synlig = useRef(new Animated.Value(1)).current;
  const vokser = useRef(new Animated.Value(0)).current;

  const gaa = (v: Animated.Value, toValue: number, duration: number, easing = Easing.out(Easing.cubic), useNativeDriver = true) =>
    new Promise<void>((ferdig) => Animated.timing(v, { toValue, duration: rolig ? 0 : duration, easing, useNativeDriver }).start(() => ferdig()));

  useEffect(() => {
    void gaa(apen, 1, 420).then(() => (opptatt.current = false));
  }, []);

  async function lukk() {
    if (opptatt.current) return;
    opptatt.current = true;
    await gaa(apen, 0, 300, Easing.inOut(Easing.cubic));
    onLukk();
  }
  async function tilbake() {
    if (side === "jobb") return lukk();
    if (opptatt.current) return;
    opptatt.current = true;
    til.setValue(0);
    skjov.setValue(-W);
    setOvergang(null);
    await gaa(skjov, 0, 300);
    setSide("jobb");
    setVisRuter(false);
    setSok("");
    opptatt.current = false;
  }
  const tilbakeNa = useRef(tilbake);
  tilbakeNa.current = tilbake;
  useEffect(() => {
    const lytter = BackHandler.addEventListener("hardwareBackPress", () => {
      void tilbakeNa.current();
      return true;
    });
    return () => lytter.remove();
  }, []);

  async function velgJobb(jobb: Aktivitet) {
    if (opptatt.current) return;
    opptatt.current = true;
    void velgAktivitet(jobb);
    // Uten ruter er det ikke mer å spørre om.
    if (ruter.length === 0) return start(null, jobb);
    const o: Overgang = rolig || traktorVist.current ? null : jobb === "broyting" ? "plog" : jobb === "stroing" ? "stroer" : null;
    void (o ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium) : Haptics.selectionAsync()).catch(() => {});
    setVisRuter(true);
    setOvergang(o);
    if (o) {
      traktorVist.current = true;
      void skrivMellomlager(TRAKTOR_VIST, new Date().toDateString()).catch(() => {});
      // Siden under og traktoren må være tegnet før det kjøres.
      await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
      await gaa(til, 1, 950, Easing.inOut(Easing.quad));
      // Klippingen nullstilles når overgangen er over, så siden må stå utenfor skjermen først.
      skjov.setValue(-W);
    } else await gaa(skjov, -W, 320);
    setSide("rute");
    setOvergang(null);
    opptatt.current = false;
  }

  async function velgRute(rute: Rute | null, fra: Ramme | null) {
    if (opptatt.current) return;
    opptatt.current = true;
    setValgtRute(rute?.id ?? null);
    if (rute && fra && !rolig) {
      vokser.setValue(0);
      setVoks({ rute, fra });
      await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
      // Klippingen endrer størrelse, og det kan ikke gjøres på animasjonstråden.
      await gaa(vokser, 1, 560, Easing.inOut(Easing.cubic), false);
    }
    await start(rute);
  }

  /** Starter turen og viser kartet. Går det ikke, står grunnen ved «Start tur» på kartet. */
  async function start(rute: Rute | null, jobb?: Aktivitet) {
    if (await startTur({ rute, jobb })) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    await gaa(synlig, 0, 380, Easing.inOut(Easing.quad));
    onLukk();
  }

  const topp = Math.max(inn.top, 12) + 4;
  const bunn = Math.max(inn.bottom, 12) + 8;
  const tittel = (tekst: string) => (
    <Text accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit style={[styles.tittel, { color: c.text }]}>
      {tekst}
    </Text>
  );

  const [forst, ...resten] = useMemo(() => {
    const alle = forvalgt ? [forvalgt, ...sorterteRuter.filter((r) => r.id !== forvalgt.id)] : sorterteRuter;
    return alle;
  }, [visRuter, ruter]);
  const ord = sok.toLocaleLowerCase("nb").split(/\s+/).filter(Boolean);
  const treff = ord.length > 0 ? sorterteRuter.filter((r) => ord.every((o) => r.name.toLocaleLowerCase("nb").includes(o))) : resten;
  const merke = (r: Rute) => (dineRuter.includes(r) ? "Din rute" : r.id === sistRute ? "Sist kjørt" : null);
  const halv = (W - KANT * 2 - MELLOM) / 2;

  const jobbside = (
    <View style={[styles.side, { backgroundColor: c.bg, paddingTop: topp, paddingBottom: bunn }]}>
      <Tilbake onPress={() => void lukk()} />
      {tittel("Hva skal du gjøre?")}
      <View style={{ flex: 1, gap: MELLOM }}>
        {([["broyting", "plog", "Brøyte"], ["stroing", "stroer", "Strø"]] as const).map(([verdi, redskap, navn], i) => (
          <Inn key={verdi} nr={i} style={{ flex: 1, maxHeight: 300 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={navn}
              accessibilityState={{ selected: aktivitet === verdi }}
              onPress={() => void velgJobb(verdi)}
              style={({ pressed }) => [styles.kort, { flex: 1, backgroundColor: c.surface, borderRadius: radius.sheet, transform: [{ scale: pressed ? 0.98 : 1 }] }]}
            >
              <JobbBilde redskap={redskap} />
              <Text style={[styles.jobb, { color: c.text }]}>{navn}</Text>
            </Pressable>
          </Inn>
        ))}
        <Inn nr={2} style={{ flexDirection: "row", gap: 10 }}>
          {ANDRE.map((a) => (
            <Pressable
              key={a.verdi}
              accessibilityRole="button"
              onPress={() => void velgJobb(a.verdi)}
              style={({ pressed }) => [styles.liten, { flexGrow: a.navn.length + 4, minHeight: size.primaryButton + 4, backgroundColor: c.surface, borderRadius: radius.card, opacity: pressed ? 0.6 : 1 }]}
            >
              <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }} numberOfLines={1} adjustsFontSizeToFit>{a.navn}</Text>
            </Pressable>
          ))}
        </Inn>
      </View>
    </View>
  );

  return (
    <Animated.View accessibilityViewIsModal onAccessibilityEscape={() => void tilbake()} style={[StyleSheet.absoluteFill, { opacity: synlig }]}>
      {/* Siden vokser opp fra «Start tur». Innholdet står i ro mens kanten går oppover. */}
      <Animated.View style={[StyleSheet.absoluteFill, styles.klipp, { borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, transform: [{ translateY: apen.interpolate({ inputRange: [0, 1], outputRange: [fraY, 0] }) }], opacity: apen.interpolate({ inputRange: [0, 0.15], outputRange: [0, 1], extrapolate: "clamp" }) }]}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, transform: [{ translateY: apen.interpolate({ inputRange: [0, 1], outputRange: [-fraY, 0] }) }] }]}>
          {visRuter && (
            <View accessibilityElementsHidden={side !== "rute"} importantForAccessibility={side === "rute" ? "auto" : "no-hide-descendants"} style={StyleSheet.absoluteFill}>
              <FlatList
                data={treff}
                keyExtractor={(r) => r.id}
                numColumns={2}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ paddingHorizontal: KANT, paddingTop: topp, paddingBottom: bunn, gap: MELLOM }}
                columnWrapperStyle={{ gap: MELLOM }}
                ListHeaderComponent={
                  <View style={{ gap: MELLOM }}>
                    <View>
                      <View style={styles.toppRad}>
                        <Tilbake onPress={() => void tilbake()} />
                        <Text style={{ color: c.muted, fontSize: 17, fontWeight: "500" }}>{AKTIVITETER.find((a) => a.verdi === aktivitet)?.navn}</Text>
                      </View>
                      {tittel("Hvilken rute?")}
                      {ruter.length > 5 && (
                        <TextInput
                          value={sok}
                          onChangeText={setSok}
                          placeholder="Søk rute"
                          placeholderTextColor={c.muted}
                          autoCorrect={false}
                          clearButtonMode="while-editing"
                          style={{ color: c.text, fontSize: 17, paddingHorizontal: 16, backgroundColor: c.surface, borderRadius: radius.control, minHeight: size.touchTarget }}
                        />
                      )}
                    </View>
                    {forst && ord.length === 0 && <RuteKort stor rute={forst} steder={steder} merke={merke(forst)} b={W - KANT * 2} h={Math.round(Math.min(236, H * 0.28))} nr={0} onVelg={velgRute} />}
                  </View>
                }
                renderItem={({ item, index }) => {
                  // Står den siste alene på raden, får den hele bredden.
                  const alene = index === treff.length - 1 && index % 2 === 0;
                  return <RuteKort key={`${item.id}-${alene}`} rute={item} steder={steder} merke={merke(item)} b={alene ? W - KANT * 2 : halv} h={alene ? 140 : 112} nr={index + 1} onVelg={velgRute} />;
                }}
                ListEmptyComponent={ord.length > 0 ? <Text style={{ color: c.muted, fontSize: 16, padding: 8 }}>Ingen ruter heter det.</Text> : undefined}
                ListFooterComponent={
                  <View style={{ gap: 10 }}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => void velgRute(null, null)}
                      style={({ pressed }) => [styles.liten, { minHeight: size.primaryButton + 4, backgroundColor: c.surface, borderRadius: radius.card, opacity: pressed ? 0.6 : 1 }]}
                    >
                      <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>Kjør uten rute</Text>
                    </Pressable>
                    <Text style={{ color: c.muted, fontSize: 12, textAlign: "center" }}>© Kartverket</Text>
                  </View>
                }
              />
            </View>
          )}
          {side === "jobb" || (visRuter && !voks) ? (
            <Klipp skjov={skjov} til={til} overgang={overgang} skjult={side === "rute"} b={W} h={H}>
              {jobbside}
            </Klipp>
          ) : null}
          {overgang && <Kjorer redskap={overgang} til={til} b={W} h={H} />}
        </Animated.View>
      </Animated.View>
      {voks && <Voksende {...voks} steder={steder} t={vokser} b={W} h={H} />}
    </Animated.View>
  );
}

/** Målene på traktoren når den kjører over skjermen, i punkter. `kant` er linjen siden klippes langs. */
function mal(redskap: "plog" | "stroer", b: number, h: number) {
  const k = redskap === "plog" ? (b / 393) * 4.25 : (b / 393) * 2.6;
  const kant = redskap === "plog" ? -90 * k : 85 * k;
  const fra = redskap === "plog" ? h + 100 * k + 30 : h + 76 * k;
  const til = redskap === "plog" ? -56 * k : -96 * k;
  return { k, kant, fra, til };
}

/**
 * Siden som skyves bort. Den står i ro mens rammen rundt flytter seg oppover, så den forsvinner nedenfra langs skjæret.
 * Rammen og innholdet flyttes like mye hver sin vei, og derfor kan alt gå på animasjonstråden.
 */
function Klipp({ skjov, til, overgang, skjult, b, h, children }: { skjov: Animated.Value; til: Animated.Value; overgang: Overgang; skjult: boolean; b: number; h: number; children: ReactNode }) {
  const vinkel = overgang === "plog" ? PLOG_VINKEL : 0;
  const m = overgang ? mal(overgang, b, h) : null;
  const linje = m ? m.fra + m.kant : h;
  const flytt = m ? m.til - m.fra : 0;
  const hoyde = h * 2;
  // Midten av rammen, slik at underkanten går gjennom linjen midt på skjermen.
  const midt = linje - hoyde / 2 / Math.cos((vinkel * Math.PI) / 180);
  const boks = { position: "absolute", left: 0, top: 0, width: b * 2, height: hoyde } as const;
  return (
    <Animated.View pointerEvents={skjult ? "none" : "box-none"} accessibilityElementsHidden={skjult} importantForAccessibility={skjult ? "no-hide-descendants" : "auto"} style={[StyleSheet.absoluteFill, { transform: [{ translateX: skjov }] }]}>
      <Animated.View
        pointerEvents="box-none"
        style={[boks, styles.klipp, { left: -b / 2, top: midt - hoyde / 2, transform: [{ translateY: til.interpolate({ inputRange: [0, 1], outputRange: [0, flytt] }) }, { rotate: `${vinkel}deg` }] }]}
      >
        <Animated.View pointerEvents="box-none" style={[boks, { transform: [{ rotate: `${-vinkel}deg` }, { translateY: til.interpolate({ inputRange: [0, 1], outputRange: [0, -flytt] }) }] }]}>
          <View style={{ position: "absolute", left: b / 2, top: hoyde / 2 - midt, width: b, height: h }}>{children}</View>
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

/** Traktoren som kjører opp over skjermen, og snøen eller grusen den etterlater seg. */
const Kjorer = memo(function Kjorer({ redskap, til, b, h }: { redskap: "plog" | "stroer"; til: Animated.Value; b: number; h: number }) {
  const { scene: s } = useTheme();
  const { k, kant, fra, til: slutt } = mal(redskap, b, h);
  const plog = redskap === "plog";
  const vei = slutt - fra;
  const biter = useMemo(
    () =>
      Array.from({ length: 70 }, (_, i) => {
        const a = Math.random();
        // Når linjen er på skjermen, fra bunnen og opp.
        const naar = Math.min(Math.max((h - Math.random() * h * 1.05 - fra - kant) / vei, 0.01), 0.9);
        const v = (Math.random() - 0.5) * 3;
        const langt = 60 + Math.random() * 130;
        return {
          naar,
          varer: plog ? 0.1 + Math.random() * 0.1 : 0.12 + Math.random() * 0.12,
          x: plog ? a * b : b / 2,
          y: fra + kant + vei * naar + (plog ? (a - 0.5) * b * (14 / 94) - 6 : 0),
          dx: plog ? 15 + Math.random() * 55 : Math.sin(v) * langt,
          dy: plog ? -(50 + Math.random() * 90) : Math.cos(v) * langt * 0.6,
          str: plog ? 7 + a * 9 + Math.random() * 9 : 2 + Math.random() * 3,
          farge: plog ? (i % 3 ? s.sno : s.snoSkygge) : i % 5 < 3 ? s.grus : s.grusMork,
        };
      }),
    [],
  );
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill, styles.klipp]}>
      {biter.map((p, i) => {
        const fram = til.interpolate({ inputRange: [p.naar, p.naar + p.varer], outputRange: [0, 1], extrapolate: "clamp" });
        const flytt = (d: number) => fram.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, d * 0.7, d] });
        return (
          <Animated.View
            key={i}
            style={{
              position: "absolute",
              left: p.x - p.str / 2,
              top: p.y - p.str / 2,
              width: p.str,
              height: p.str,
              borderRadius: p.str / 2,
              backgroundColor: p.farge,
              opacity: fram.interpolate({ inputRange: [0, 0.02, 0.5, 1], outputRange: [0, 1, 0.9, 0] }),
              transform: [{ translateX: flytt(p.dx) }, { translateY: flytt(p.dy) }],
            }}
          />
        );
      })}
      <Animated.View style={{ position: "absolute", left: b / 2 - 50 * k, top: fra - 100 * k, transform: [{ translateY: til.interpolate({ inputRange: [0, 1], outputRange: [0, vei] }) }] }}>
        <Traktor redskap={redskap} str={k} opp />
      </Animated.View>
    </View>
  );
});

/** Bildet av ruten som vokser fra kortet til det fyller skjermen. Kartet under har samme rute når det tones bort. */
function Voksende({ rute, fra, steder, t, b, h }: { rute: Rute; fra: Ramme; steder: Parameters<typeof rutepunkter>[1]; t: Animated.Value; b: number; h: number }) {
  const { c, radius } = useTheme();
  const { u, forstorr, dekk } = useMemo(() => {
    const punkter = rutepunkter(rute, steder);
    const u = kortutsnitt(punkter, fra.w, fra.h);
    const forstorr = Math.max(utsnitt(punkter, b, h - 260, 45).skala / u.skala, 1);
    // Så mye av kartet trengs når det fyller skjermen.
    return { u, forstorr, dekk: { venstre: Math.max(b / 2 / forstorr, fra.w / 2), hoyre: Math.max(b / 2 / forstorr, fra.w / 2), opp: Math.max(h / 2 / forstorr, fra.h / 2), ned: Math.max(h / 2 / forstorr, fra.h / 2) } };
  }, []);
  const mellom = (a: number, z: number) => t.interpolate({ inputRange: [0, 1], outputRange: [a, z] });
  return (
    <Animated.View style={[styles.klipp, { position: "absolute", backgroundColor: c.raised, left: mellom(fra.x, 0), top: mellom(fra.y, 0), width: mellom(fra.w, b), height: mellom(fra.h, h), borderRadius: mellom(radius.sheet, 0) }]}>
      <Animated.View style={{ position: "absolute", width: 0, height: 0, left: mellom(fra.w / 2, b / 2), top: mellom(fra.h / 2, h / 2), transform: [{ scale: mellom(1, forstorr) }] }}>
        <RuteBilde rute={rute} steder={steder} utsnitt={u} dekk={dekk} strek={Math.min(5, Math.max(2.6, 8 / forstorr))} />
      </Animated.View>
    </Animated.View>
  );
}

const kortutsnitt = (punkter: ReturnType<typeof rutepunkter>, b: number, h: number) => utsnitt(punkter, b, h, b > 250 ? 34 : 20);

/** Ett kort per rute: bildet, navnet og hvor lang den er. */
const RuteKort = memo(function RuteKort({ rute, steder, merke, stor, b, h, nr, onVelg }: { rute: Rute; steder: Parameters<typeof rutepunkter>[1]; merke: string | null; stor?: boolean; b: number; h: number; nr: number; onVelg: (r: Rute, fra: Ramme | null) => void }) {
  const { c, radius } = useTheme();
  const bilde = useRef<ComponentRef<typeof View>>(null);
  const punkter = useMemo(() => rutepunkter(rute, steder), [rute, steder]);
  const u = useMemo(() => (punkter.length > 0 ? kortutsnitt(punkter, b, h) : null), [punkter, b, h]);
  const dekk = useMemo(() => ({ venstre: b / 2, hoyre: b / 2, opp: h / 2, ned: h / 2 }), [b, h]);
  const under = [omRuten(rute), stor && tildeling(rute)?.equipment_name].filter(Boolean).join(" · ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[rute.name, merke, under].filter(Boolean).join(", ")}
      accessibilityHint="Starter turen"
      onPress={() => (u ? bilde.current?.measureInWindow((x, y, w, hh) => onVelg(rute, { x, y, w, h: hh })) : onVelg(rute, null))}
      style={({ pressed }) => [styles.kort, { width: b, backgroundColor: c.surface, borderRadius: radius.sheet, transform: [{ scale: pressed ? 0.98 : 1 }] }]}
    >
      <View ref={bilde} collapsable={false} style={[styles.klipp, { height: h, alignItems: "center", justifyContent: "center", backgroundColor: c.raised }]}>
        {u ? <RuteBilde rute={rute} steder={steder} utsnitt={u} dekk={dekk} strek={stor ? 5 : 4} tegnEtter={300 + Math.min(nr, 6) * 120} /> : <Ikon navn="sted" farge={c.muted} str={28} />}
      </View>
      <View style={stor ? styles.storTekst : styles.litenTekst}>
        <Text style={[stor ? styles.storNavn : styles.navn, { color: c.text }]} numberOfLines={2}>{rute.name}</Text>
        {!!merke && !stor && <Text style={[styles.merke, { color: c.ok }]}>{merke}</Text>}
        <Text style={{ color: c.muted, fontSize: stor ? 16 : 14 }} numberOfLines={2}>
          {!!merke && stor && <Text style={[styles.merke, { color: c.ok, fontSize: 16 }]}>{merke} · </Text>}
          {under}
        </Text>
      </View>
    </Pressable>
  );
});

/** Kortene kommer inn etter hverandre. */
function Inn({ nr, style, children }: { nr: number; style: object; children: ReactNode }) {
  const inne = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(inne, { toValue: 1, duration: 420, delay: 80 + nr * 70, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, []);
  return <Animated.View style={[style, { opacity: inne, transform: [{ translateY: inne.interpolate({ inputRange: [0, 1], outputRange: [24, 0] }) }] }]}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
  klipp: { overflow: "hidden" },
  side: { flex: 1, paddingHorizontal: KANT },
  toppRad: { flexDirection: "row", alignItems: "center", gap: 12 },
  tittel: { fontSize: 34, fontWeight: "700", letterSpacing: -1, marginTop: 14, marginBottom: 16, marginLeft: 4 },
  kort: { borderCurve: "continuous", overflow: "hidden" },
  jobb: { fontSize: 25, fontWeight: "700", letterSpacing: -0.6, paddingHorizontal: 20, paddingVertical: 16 },
  liten: { borderCurve: "continuous", alignItems: "center", justifyContent: "center", paddingHorizontal: 8 },
  storTekst: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 18, gap: 3 },
  storNavn: { fontSize: 25, fontWeight: "700", letterSpacing: -0.7 },
  litenTekst: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 15, gap: 2 },
  navn: { fontSize: 17, fontWeight: "600", letterSpacing: -0.3 },
  merke: { fontSize: 14, fontWeight: "600" },
});
