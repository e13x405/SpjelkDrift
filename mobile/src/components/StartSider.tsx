// Sidene som åpnes fra kartet før turen: rutene som kart, og jobbene som ikke er brøyting eller strøing. De glir inn fra
// høyre. Bildet av ruten du velger, vokser til det blir kartet under, som da alt viser den samme ruten.
import * as Haptics from "expo-haptics";
import { memo, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Animated, BackHandler, Easing, FlatList, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { punkterPerEnhet, tilVerden, utsnitt } from "../lib/rutebilde";
import { AKTIVITETER, type Aktivitet, type Rute, type Sted } from "../lib/sesongdrift";
import { useTheme } from "../lib/theme";
import { useTur } from "../lib/tur";
import { useRolig } from "../lib/useRolig";
import { omRuten, tildeling, type useStart } from "../lib/useStart";
import type { P } from "../lib/vei";
import { Ikon } from "./Ikon";
import { RuteBilde, rutepunkter } from "./RuteBilde";
import { Tilbake } from "./Tilbake";

type Ramme = { x: number; y: number; w: number; h: number };
/** Hvor kartet viser ruten: punktet i midten, hvor langt ned på skjermen det er, og meter per punkt. */
export type Kartutsnitt = { midt: P; y: number; mPerPunkt: number };

const KANT = 16;
const MELLOM = 12;
/** Det som ikke har sin egen knapp på kartet. */
const ANDRE = AKTIVITETER.filter((a) => a.verdi !== "broyting" && a.verdi !== "stroing");

const spill = (v: Animated.Value, toValue: number, duration: number, easing = Easing.out(Easing.cubic), useNativeDriver = true) =>
  new Promise<void>((ferdig) => Animated.timing(v, { toValue, duration, easing, useNativeDriver }).start(() => ferdig()));

/** En side som glir inn over kartet. `children` får en funksjon som lukker den. */
function Side({ onLukk, children }: { onLukk: () => void; children: (lukk: () => void) => ReactNode }) {
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const rolig = useRolig();
  const inne = useRef(new Animated.Value(0)).current;
  const lukkes = useRef(false);
  useEffect(() => void spill(inne, 1, 340), []);
  async function lukk() {
    if (lukkes.current) return;
    lukkes.current = true;
    await spill(inne, 0, rolig ? 0 : 260);
    onLukk();
  }
  const lukkNa = useRef(lukk);
  lukkNa.current = lukk;
  useEffect(() => {
    const lytter = BackHandler.addEventListener("hardwareBackPress", () => {
      void lukkNa.current();
      return true;
    });
    return () => lytter.remove();
  }, []);
  return (
    <Animated.View
      accessibilityViewIsModal
      onAccessibilityEscape={() => void lukk()}
      style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }, rolig ? { opacity: inne } : { transform: [{ translateX: inne.interpolate({ inputRange: [0, 1], outputRange: [width, 0] }) }] }]}
    >
      {children(() => void lukk())}
    </Animated.View>
  );
}

function useMarg() {
  const inn = useSafeAreaInsets();
  return { paddingHorizontal: KANT, paddingTop: Math.max(inn.top, 12) + 4, paddingBottom: Math.max(inn.bottom, 12) + 8 };
}

function Tittel({ children }: { children: string }) {
  const { c } = useTheme();
  return (
    <Text accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit style={[styles.tittel, { color: c.text }]}>
      {children}
    </Text>
  );
}

/** Høvling, bortkjøring og annet. Trykket starter turen. */
export function JobbValg({ onVelg, onLukk }: { onVelg: (jobb: Aktivitet) => void; onLukk: () => void }) {
  const { c, radius, size } = useTheme();
  const marg = useMarg();
  return (
    <Side onLukk={onLukk}>
      {(lukk) => (
        <View style={marg}>
          <Tilbake onPress={lukk} />
          <Tittel>Annen jobb</Tittel>
          <View style={[styles.kort, { backgroundColor: c.surface, borderRadius: radius.card }]}>
            {ANDRE.map((a, i) => (
              <Pressable
                key={a.verdi}
                accessibilityRole="button"
                accessibilityHint="Starter turen"
                onPress={() => {
                  lukk();
                  onVelg(a.verdi);
                }}
                style={({ pressed }) => [styles.rad, { minHeight: size.glove, backgroundColor: pressed ? c.raised : "transparent" }, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }]}
              >
                <Text style={{ color: c.text, fontSize: 19, fontWeight: "600" }}>{a.navn}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}
    </Side>
  );
}

type RuteValgProps = {
  valg: ReturnType<typeof useStart>;
  /** Slik kartet under kommer til å vise ruten. */
  kartutsnitt: (r: Rute) => Kartutsnitt | null;
  onLukk: () => void;
};

/** Rutene med kart. Den som er valgt nå, ligger stort øverst. */
export function RuteValg({ valg, kartutsnitt, onLukk }: RuteValgProps) {
  const { c, radius, size } = useTheme();
  const marg = useMarg();
  const { width: W, height: H } = useWindowDimensions();
  const rolig = useRolig();
  const { ruter, steder } = useTur();
  const { rute: valgt, setValgtRute, dineRuter, sorterteRuter, sistRute } = valg;
  const [sok, setSok] = useState("");
  const [voks, setVoks] = useState<{ rute: Rute; fra: Ramme; til: Kartutsnitt } | null>(null);
  const vokser = useRef(new Animated.Value(0)).current;
  const synlig = useRef(new Animated.Value(1)).current;
  const opptatt = useRef(false);

  // Rekkefølgen holdes mens siden er åpen, så kortene ikke bytter plass når en rute trykkes.
  const [forst, ...resten] = useMemo(() => (valgt ? [valgt, ...sorterteRuter.filter((r) => r.id !== valgt.id)] : sorterteRuter), [ruter]);
  const ord = sok.toLocaleLowerCase("nb").split(/\s+/).filter(Boolean);
  const treff = ord.length > 0 ? sorterteRuter.filter((r) => ord.every((o) => r.name.toLocaleLowerCase("nb").includes(o))) : resten;
  const merke = (r: Rute) => (dineRuter.includes(r) ? "Din rute" : r.id === sistRute ? "Sist kjørt" : null);
  const halv = (W - KANT * 2 - MELLOM) / 2;

  async function velg(rute: Rute, fra: Ramme | null) {
    if (opptatt.current) return;
    opptatt.current = true;
    void Haptics.selectionAsync().catch(() => {});
    setValgtRute(rute.id);
    const til = kartutsnitt(rute);
    if (fra && til && !rolig) {
      setVoks({ rute, fra, til });
      await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
      // Rammen endrer størrelse, og det kan ikke gjøres på animasjonstråden.
      await spill(vokser, 1, 520, Easing.inOut(Easing.cubic), false);
    }
    await spill(synlig, 0, 260, Easing.inOut(Easing.quad));
    onLukk();
  }

  return (
    <Animated.View style={[StyleSheet.absoluteFill, { opacity: synlig }]}>
      <Side onLukk={onLukk}>
        {(lukk) => (
          <FlatList
            data={treff}
            keyExtractor={(r) => r.id}
            numColumns={2}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[marg, { gap: MELLOM }]}
            columnWrapperStyle={{ gap: MELLOM }}
            ListHeaderComponent={
              <View style={{ gap: MELLOM }}>
                <View>
                  <Tilbake onPress={lukk} />
                  <Tittel>Hvilken rute?</Tittel>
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
                {forst && ord.length === 0 && <RuteKort stor rute={forst} steder={steder} merke={merke(forst)} valgt={forst.id === valgt?.id} b={W - KANT * 2} h={Math.round(Math.min(236, H * 0.28))} nr={0} onVelg={velg} />}
              </View>
            }
            renderItem={({ item, index }) => {
              // Står den siste alene på raden, får den hele bredden.
              const alene = index === treff.length - 1 && index % 2 === 0;
              return <RuteKort key={`${item.id}-${alene}`} rute={item} steder={steder} merke={merke(item)} valgt={item.id === valgt?.id} b={alene ? W - KANT * 2 : halv} h={alene ? 140 : 112} nr={index + 1} onVelg={velg} />;
            }}
            ListEmptyComponent={ord.length > 0 ? <Text style={{ color: c.muted, fontSize: 16, padding: 8 }}>Ingen ruter heter det.</Text> : undefined}
            ListFooterComponent={
              <View style={{ gap: 10 }}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setValgtRute(null);
                    lukk();
                  }}
                  style={({ pressed }) => [styles.utenRute, { minHeight: size.primaryButton + 4, backgroundColor: c.surface, borderRadius: radius.card, opacity: pressed ? 0.6 : 1 }]}
                >
                  <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>Kjør uten rute</Text>
                </Pressable>
                <Text style={{ color: c.muted, fontSize: 12, textAlign: "center" }}>© Kartverket</Text>
              </View>
            }
          />
        )}
      </Side>
      {voks && <Voksende {...voks} steder={steder} t={vokser} b={W} h={H} />}
    </Animated.View>
  );
}

/** Bildet av ruten som vokser fra kortet til det ligger nøyaktig over ruten på kartet. */
function Voksende({ rute, fra, til, steder, t, b, h }: { rute: Rute; fra: Ramme; til: Kartutsnitt; steder: Sted[]; t: Animated.Value; b: number; h: number }) {
  const { c, radius } = useTheme();
  const { u, forstorr, x, y, dekk } = useMemo(() => {
    const u = kortutsnitt(rutepunkter(rute, steder), fra.w, fra.h);
    const skala = punkterPerEnhet(til.midt.lat, til.mPerPunkt);
    const forstorr = skala / u.skala;
    const midt = tilVerden(til.midt);
    // Der midten av bildet havner på skjermen, og så mye av kartet som trengs til hver side når det er fullt utvokst.
    const x = b / 2 + (u.x - midt.x) * skala;
    const y = til.y + (u.y - midt.y) * skala;
    const minst = (v: number, kort: number) => Math.max(v / forstorr, kort / 2);
    return { u, forstorr, x, y, dekk: { venstre: minst(x, fra.w), hoyre: minst(b - x, fra.w), opp: minst(y, fra.h), ned: minst(h - y, fra.h) } };
  }, []);
  const mellom = (a: number, z: number) => t.interpolate({ inputRange: [0, 1], outputRange: [a, z] });
  return (
    <Animated.View style={{ position: "absolute", overflow: "hidden", backgroundColor: c.raised, left: mellom(fra.x, 0), top: mellom(fra.y, 0), width: mellom(fra.w, b), height: mellom(fra.h, h), borderRadius: mellom(radius.sheet, 0) }}>
      <Animated.View style={{ position: "absolute", width: 0, height: 0, left: mellom(fra.w / 2, x), top: mellom(fra.h / 2, y), transform: [{ scale: mellom(1, forstorr) }] }}>
        <RuteBilde rute={rute} steder={steder} utsnitt={u} dekk={dekk} strek={Math.min(5, Math.max(2.6, 7 / forstorr))} />
      </Animated.View>
    </Animated.View>
  );
}

const kortutsnitt = (punkter: P[], b: number, h: number) => utsnitt(punkter, b, h, b > 250 ? 34 : 20);

/** Ett kort per rute: bildet, navnet og hvor lang den er. */
const RuteKort = memo(function RuteKort({ rute, steder, merke, valgt, stor, b, h, nr, onVelg }: { rute: Rute; steder: Sted[]; merke: string | null; valgt: boolean; stor?: boolean; b: number; h: number; nr: number; onVelg: (r: Rute, fra: Ramme | null) => void }) {
  const { c, radius } = useTheme();
  const bilde = useRef<ComponentRef<typeof View>>(null);
  const u = useMemo(() => {
    const punkter = rutepunkter(rute, steder);
    return punkter.length > 0 ? kortutsnitt(punkter, b, h) : null;
  }, [rute, steder, b, h]);
  const dekk = useMemo(() => ({ venstre: b / 2, hoyre: b / 2, opp: h / 2, ned: h / 2 }), [b, h]);
  const under = [omRuten(rute), stor && tildeling(rute)?.equipment_name].filter(Boolean).join(" · ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: valgt }}
      accessibilityLabel={[rute.name, merke, under].filter(Boolean).join(", ")}
      onPress={() => (u ? bilde.current?.measureInWindow((x, y, w, hh) => onVelg(rute, { x, y, w, h: hh })) : onVelg(rute, null))}
      style={({ pressed }) => [styles.kort, { width: b, backgroundColor: c.surface, borderRadius: radius.sheet, transform: [{ scale: pressed ? 0.98 : 1 }] }]}
    >
      <View ref={bilde} collapsable={false} style={{ overflow: "hidden", height: h, alignItems: "center", justifyContent: "center", backgroundColor: c.raised }}>
        {u ? <RuteBilde rute={rute} steder={steder} utsnitt={u} dekk={dekk} strek={stor ? 5 : 4} tegnEtter={200 + Math.min(nr, 6) * 90} /> : <Ikon navn="sted" farge={c.muted} str={28} />}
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

const styles = StyleSheet.create({
  tittel: { fontSize: 34, fontWeight: "700", letterSpacing: -1, marginTop: 14, marginBottom: 16, marginLeft: 4 },
  kort: { borderCurve: "continuous", overflow: "hidden" },
  rad: { justifyContent: "center", paddingHorizontal: 20 },
  utenRute: { borderCurve: "continuous", alignItems: "center", justifyContent: "center" },
  storTekst: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 18, gap: 3 },
  storNavn: { fontSize: 25, fontWeight: "700", letterSpacing: -0.7 },
  litenTekst: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 15, gap: 2 },
  navn: { fontSize: 17, fontWeight: "600", letterSpacing: -0.3 },
  merke: { fontSize: 14, fontWeight: "600" },
});
