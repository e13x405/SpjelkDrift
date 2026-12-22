// «Tur pågår»: kart i fullskjerm med ruten, stedene og bilen. Én hovedhandling: «Ferdig med stedet».
// Over hovedknappen velger sjåføren hva hen gjør (brøyting, strøing …) med ett trykk.
// Inne på et tegnet område (parkeringsplass) står kartet i ro og viser hva som er kjørt og hva som gjenstår.
// I fart vises bare det som kan leses på et øyekast: hvor langt det er, hvilken vei, og navnet på stedet.
import * as Haptics from "expo-haptics";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { Redirect, router } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import MapView, { Marker, Polyline, UrlTile } from "react-native-maps";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BilMarkor, GLI_MS } from "../components/BilMarkor";
import { HoldKnapp } from "../components/HoldKnapp";
import { HjelpSporsmal } from "../components/HjelpSporsmal";
import { OmradeTegning } from "../components/OmradeTegning";
import { RuteTegning } from "../components/RuteTegning";
import { NyttSted } from "../components/NyttSted";
import { Ikon, type IkonNavn } from "../components/Ikon";
import { erExpoGo } from "../lib/gps";
import { meld } from "../lib/melding";
import { kjorHit } from "../lib/veibeskrivelse";
import { useKartPosisjon } from "../lib/kartposisjon";
import { erFramme, forlatt, kamera, peiling, stedetHer, tilSted, type Opphold } from "../lib/kjoring";
import { lagOmrader, omradeKamera, visAndel } from "../lib/omrade";
import { useKjorer } from "../lib/useKjorer";
import { useOmrade } from "../lib/useOmrade";
import { lesMellomlager, lesNokkel, skrivMellomlager, spor, vedEndring } from "../lib/lager";
import { AKTIVITETER, type Rute, type Stopp } from "../lib/sesongdrift";
import { useTheme } from "../lib/theme";
import { useTur } from "../lib/tur";

// Kartverkets åpne WMTS-cache (gratis, krever kreditering «© Kartverket»).
type Kartlag = "topo" | "graatone" | "flyfoto" | "natt";
/** Uten url er det kartet som følger med telefonen. */
type Lagkilde = { navn: string; url?: string; kreditt?: string; maksZoom: number };
const KARTLAG: Partial<Record<Kartlag, Lagkilde>> = {
  topo: { navn: "Kart", url: "https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png", kreditt: "© Kartverket", maksZoom: 18 },
  graatone: { navn: "Gråtone", url: "https://cache.kartverket.no/v1/wmts/1.0.0/topograatone/default/webmercator/{z}/{y}/{x}.png", kreditt: "© Kartverket", maksZoom: 18 },
};
// Flyfoto vises bare når en kilde er satt opp (samme kilde som web, f.eks. Esri World Imagery med API-nøkkel).
const FLYFOTO_URL = process.env.EXPO_PUBLIC_FLYFOTO_URL;
if (FLYFOTO_URL) {
  KARTLAG.flyfoto = {
    navn: "Flyfoto",
    url: FLYFOTO_URL,
    kreditt: process.env.EXPO_PUBLIC_FLYFOTO_KREDITT ?? "Flyfoto",
    maksZoom: Number(process.env.EXPO_PUBLIC_FLYFOTO_MAKS_ZOOM ?? 19),
  };
}
// Kartverkets kart er lyst og blender i en mørk bil. iPhone har et mørkt kart innebygd.
if (Platform.OS === "ios") KARTLAG.natt = { navn: "Mørkt", maksZoom: 19 };
const kartlagListe = Object.keys(KARTLAG) as Kartlag[];

const NORGE = { latitude: 63.43, longitude: 10.4, latitudeDelta: 8, longitudeDelta: 8 };

/** Hvor bredt det blir gjort rent, og hva sjåføren kan velge. Huskes på telefonen for hver aktivitet. */
const BREDDER = [2, 2.5, 3, 3.5, 4, 5, 6];
const STANDARDBREDDE = 3;
/** Aktivitetene som skal dekke hele området. */
const DEKKER = ["broyting", "stroing", "hovling"];

function visAvstand(m: number) {
  return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace(".", ",")} km`;
}

const visTall = (n: number) => String(n).replace(".", ",");

function visVarighet(fraIso: string) {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(fraIso)) / 60_000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} t ${min % 60} min`;
}

function visTid(fraIso: string, na: number) {
  const s = Math.max(0, Math.floor((na - Date.parse(fraIso)) / 1000));
  const t = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${String(t).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

const STATUSTEKST: Record<Stopp["status"], string> = {
  venter: "Venter",
  besokt: "Besøkt",
  ferdig: "Ferdig",
  hoppet_over: "Hoppet over",
};

export default function TurPagar() {
  const { c, radius, size, scheme } = useTheme();
  const inn = useSafeAreaInsets();
  const { tur, steder, ventende, tilkoblet, modus, avslutt, settStatus, aktivitet, velgAktivitet, aktivitetFra, nyttSted, valgtSted, velgSted: setValgtSted, hjelper } = useTur();
  const kart = useRef<MapView>(null);
  const { pos: posisjon, retning } = useKartPosisjon();
  const [sporet, setSporet] = useState<{ latitude: number; longitude: number }[]>([]);
  // Til sjåføren velger selv, følger kartet lys og mørk modus.
  const [valgtLag, setLag] = useState<Kartlag | null>(null);
  const lag = valgtLag ?? (scheme === "dark" && KARTLAG.natt ? "natt" : "topo");
  const kilde = KARTLAG[lag] ?? KARTLAG.topo!;
  const [visLag, setVisLag] = useState(false);
  const [folg, setFolg] = useState(true);
  const [visListe, setVisListe] = useState(false);
  // Hvor bilen sto da sjåføren trykket «Nytt sted», så punktet ikke flytter seg mens navnet skrives.
  const [nyttHer, setNyttHer] = useState<{ lat: number; lon: number } | null>(null);
  const [na, setNa] = useState(Date.now());
  const { height: skjermHoyde, width: skjermBredde } = useWindowDimensions();
  const [arkHoyde, setArkHoyde] = useState(0);
  const kjorer = useKjorer(posisjon);
  // Sjåføren (eller passasjeren) kan åpne hele arket i fart. Det gjelder til bilen stopper.
  const [apnet, setApnet] = useState(false);
  // Steder bilen har kjørt fra uten at de er markert ferdig.
  const opphold = useRef<Opphold>(new Map());
  const [forlatte, setForlatte] = useState<{ sted: Stopp; at: number }[]>([]);
  // Veier og områder som er tegnet i ruten, fra mellomlageret så de vises uten dekning også.
  const [ruteTegning, setRuteTegning] = useState<Rute["roads"]>([]);
  const ruteId = tur?.route_id ?? null;
  useEffect(() => {
    if (!ruteId) return setRuteTegning([]);
    lesMellomlager()
      .then((m) => setRuteTegning(m.ruter.find((r) => r.id === ruteId)?.roads ?? []))
      .catch(() => setRuteTegning([]));
  }, [ruteId]);

  const [bredder, setBredder] = useState<Record<string, number>>({});
  useEffect(() => {
    lesNokkel<Record<string, number>>("skjaerbredde").then((b) => b && setBredder(b)).catch(() => {});
  }, []);
  const bredde = bredder[aktivitet] ?? STANDARDBREDDE;
  const omrader = useMemo(() => lagOmrader(tur?.stops ?? [], steder, ruteTegning), [tur?.stops, steder, ruteTegning]);
  const { omrade, andel, kjort } = useOmrade(tur?.id, omrader, posisjon, bredde, aktivitetFra);
  const dekker = DEKKER.includes(aktivitet);
  // Meter per punkt på skjermen, så streken på kartet blir like bred som skjæret.
  const [mPerPunkt, setMPerPunkt] = useState(0.5);
  // Hvor mye som var kjørt da bilen forlot stedet, til spørsmålet «Ferdig med …?».
  const andeler = useRef(new Map<string, number>());
  if (omrade?.siteId && dekker) andeler.current.set(omrade.siteId, andel);

  // GPS-status. Kartet flytter ikke prikken av små utslag når bilen står, så «mistet» gjelder
  // bare når bilen var i fart sist og det har gått over et minutt.
  const gpsAdvarsel = !posisjon
    ? "Venter på GPS-signal …"
    : (posisjon.fart ?? 0) >= 2 && na - posisjon.t > 60_000
      ? "Mistet GPS-signal. Sjekk at posisjon er på og at appen får kjøre i bakgrunnen."
      : posisjon.noyaktighet > 500
        ? "Posisjonen er grov. Slå på «Nøyaktig posisjon» for SpjelkDrift i Innstillinger."
      : posisjon.noyaktighet > 50
        ? "Svakt GPS-signal, posisjonen kan være unøyaktig"
        : null;

  // Klokka på kortet.
  useEffect(() => {
    const id = setInterval(() => setNa(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  // Telefonen står i holder, så skjermen holdes på så lenge turen vises.
  useEffect(() => {
    void activateKeepAwakeAsync("tur");
    return () => void deactivateKeepAwake("tur");
  }, []);

  // Sporet leses fra telefonen, høyst hvert 5. sekund.
  useEffect(() => {
    if (!tur) return;
    let venter = false;
    const les = () => void spor(tur.id).then(setSporet);
    les();
    const av = vedEndring(() => {
      if (venter) return;
      venter = true;
      setTimeout(() => {
        venter = false;
        les();
      }, 5_000);
    });
    return av;
  }, [tur?.id]);

  const sisteRetning = useRef(0);
  useEffect(() => {
    // Som i Apple Maps: kartet følger bilen og snur seg etter kjøreretningen. Kameraet glir like lenge
    // som pilen, så de holder følge.
    if (retning != null) sisteRetning.current = retning;
    if (!folg || !posisjon) return;
    const skjerm = { hoyde: skjermHoyde, bredde: skjermBredde, topp: inn.top + 110, ark: arkHoyde };
    const k = omrade
      ? omradeKamera(omrade.flater, posisjon, skjerm)
      : kamera(posisjon, sisteRetning.current, kjorer ? (posisjon.fart ?? 0) : 0, skjerm);
    setMPerPunkt(k.mPerPunkt);
    const { mPerPunkt: _, ...mot } = k;
    kart.current?.animateCamera(mot, { duration: GLI_MS });
  }, [folg, posisjon, retning, kjorer, omrade, arkHoyde, skjermHoyde, skjermBredde]);

  // Er kartet flyttet, går det tilbake til bilen av seg selv under kjøring.
  useEffect(() => {
    if (folg || !(kjorer || omrade)) return;
    const id = setTimeout(() => setFolg(true), 12_000);
    return () => clearTimeout(id);
  }, [folg, kjorer, omrade?.id]);

  useEffect(() => {
    if (!kjorer) return setApnet(false);
    setVisListe(false);
    setVisLag(false);
  }, [kjorer]);

  const stops = tur?.stops ?? [];
  const ferdige = stops.filter((s) => s.status === "ferdig" || s.status === "hoppet_over").length;
  // Stedet knappen gjelder: det sjåføren har valgt, ellers det bilen står på, ellers neste i ruta.
  // Hjelperen tar ruta bakfra, så de to møtes på midten og ikke kjører til samme sted.
  const gjenstar = stops
    .filter((s) => s.status === "venter" || s.status === "besokt")
    .map((s) => ({ ...s, flater: omrader.find((o) => o.siteId === s.site_id)?.flater }));
  if (hjelper) gjenstar.reverse();
  const her = posisjon ? stedetHer(posisjon, gjenstar) : undefined;
  const neste = gjenstar.find((s) => s.site_id === valgtSted) ?? her ?? gjenstar[0] ?? null;
  const avstandNeste = useMemo(
    () => (neste && posisjon ? tilSted(posisjon, neste) : null),
    [neste, posisjon],
  );
  const framme = !!neste && !!posisjon && erFramme(posisjon, neste);
  /** Bilen er inne på området til stedet arket viser. */
  const paaOmradet = !!omrade && !!neste && omrade.siteId === neste.site_id;

  // Et lite dunk når bilen er framme, så sjåføren slipper å følge med på skjermen.
  useEffect(() => {
    if (framme) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  }, [framme, neste?.site_id]);

  // Har bilen vært på et sted og kjørt videre, spør vi om det er ferdig, så det ikke glemmes.
  useEffect(() => {
    if (!posisjon || posisjon.noyaktighet > 50) return;
    const nye = forlatt(opphold.current, posisjon, gjenstar);
    if (nye.length > 0) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    setForlatte((f) => {
      const igjen = f.filter((x) => x.sted.site_id !== her?.site_id && !nye.some((n) => n.sted.site_id === x.sted.site_id));
      return nye.length === 0 && igjen.length === f.length ? f : [...igjen, ...nye];
    });
  }, [posisjon]);
  const sporOm = forlatte.find((f) => gjenstar.some((s) => s.site_id === f.sted.site_id));
  const glemSporsmal = (id: string) => setForlatte((f) => f.filter((x) => x.sted.site_id !== id));

  /** I fart, på vei til neste sted: bare det viktigste. */
  const enkel = kjorer && !framme && !omrade && !apnet && !!neste;
  // Portkode og «pass opp for …» står på stedet, og skal vises der jobben gjøres.
  const merknad = neste ? steder.find((s) => s.id === neste.site_id)?.note : null;

  if (!tur) return <Redirect href="/" />;

  function byttBredde() {
    const ny = { ...bredder, [aktivitet]: BREDDER[(BREDDER.indexOf(bredde) + 1) % BREDDER.length] };
    setBredder(ny);
    void skrivMellomlager("skjaerbredde", ny);
  }

  /** «Ferdig med stedet» med Angre i beskjeden, så et feiltrykk med hansker lett rettes. */
  function ferdigMedSted(s: Stopp, at?: number) {
    void settStatus(s.site_id, "ferdig", at);
    if (at == null || valgtSted === s.site_id) setValgtSted(null);
    meld({
      tekst: `Ferdig: ${s.name}`,
      undertekst: tilkoblet ? undefined : "Lagret på telefonen, sendes når du har dekning",
      tone: tilkoblet ? "ok" : "venter",
      plass: "topp",
      valg: { tekst: "Angre", gjor: () => void settStatus(s.site_id, null) },
    });
  }
  const igjen = stops.length - ferdige;

  /** Kort oppsummering etter turen, så sjåføren ser at den er lagret. */
  async function avsluttTuren() {
    if (!tur) return;
    const oppsummering = [visVarighet(tur.started_at), stops.length > 0 ? `${ferdige} av ${stops.length} steder` : ""].filter(Boolean).join(" · ");
    await avslutt();
    meld({
      tekst: "Turen er avsluttet",
      undertekst: tilkoblet ? oppsummering : `${oppsummering} · sendes når du har dekning`,
      tone: tilkoblet ? "ok" : "venter",
      plass: "topp",
    });
  }

  const flate = { backgroundColor: c.surface, borderColor: c.line, borderWidth: StyleSheet.hairlineWidth };
  const graa = { backgroundColor: c.raised, borderRadius: radius.control, minHeight: size.glove };
  const ikonknapp = (navn: IkonNavn, etikett: string, onPress: () => void, aktiv = false) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={etikett}
      onPress={onPress}
      style={({ pressed }) => [styles.ikonknapp, { width: size.glove, height: size.glove }, (aktiv || pressed) && { backgroundColor: c.raised }]}
    >
      <Ikon navn={navn} farge={aktiv ? c.link : c.text} />
    </Pressable>
  );

  const markorFarge = (s: Stopp) =>
    s.status === "ferdig" ? c.ok : s.status === "hoppet_over" ? c.muted : s.status === "besokt" ? c.action : c.surface;
  const sporOmAndel = sporOm ? andeler.current.get(sporOm.sted.site_id) : undefined;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <MapView
        ref={kart}
        style={StyleSheet.absoluteFill}
        initialRegion={
          posisjon
            ? { latitude: posisjon.lat, longitude: posisjon.lon, latitudeDelta: 0.01, longitudeDelta: 0.01 }
            : stops[0]
              ? { latitude: stops[0].lat, longitude: stops[0].lon, latitudeDelta: 0.02, longitudeDelta: 0.02 }
              : NORGE
        }
        mapType={Platform.OS === "android" ? "none" : "standard"}
        userInterfaceStyle={scheme}
        rotateEnabled={!omrade}
        pitchEnabled={false}
        showsCompass={false}
        showsPointsOfInterests={false}
        toolbarEnabled={false}
        onPanDrag={() => setFolg(false)}
        onRegionChangeComplete={(r) => omrade && setMPerPunkt((r.latitudeDelta * 111_320) / skjermHoyde)}
        onRegionChangeStart={(_r, d) => d?.isGesture && setFolg(false)}
      >
        {kilde.url && (
          <UrlTile key={lag} urlTemplate={kilde.url} maximumZ={19} maximumNativeZ={kilde.maksZoom} shouldReplaceMapContent tileCacheMaxAge={7 * 24 * 3600} zIndex={-1} />
        )}
        <RuteTegning veier={omrade ? ruteTegning.filter((v) => v.id !== omrade.veiId) : ruteTegning} />
        {omrade && <OmradeTegning omrade={omrade} kjort={dekker ? kjort : []} bredde={bredde / mPerPunkt} />}
        {!omrade && sporet.length > 1 && <Polyline coordinates={sporet} strokeColor={c.ok} strokeWidth={6} lineCap="round" lineJoin="round" />}
        {stops.map((s) => (
          <Marker
            key={`${s.site_id}-${s.status}-${s === neste}`}
            coordinate={{ latitude: s.lat, longitude: s.lon }}
            title={s.name}
            description={STATUSTEKST[s.status]}
            anchor={{ x: 0.5, y: 0.5 }}
            tracksViewChanges={false}
          >
            <View
              style={[
                styles.stedPrikk,
                { backgroundColor: markorFarge(s), borderColor: s === neste ? c.action : c.bg },
                s === neste && styles.stedPrikkNeste,
              ]}
            />
          </Marker>
        ))}
        {posisjon && <BilMarkor pos={posisjon} retning={retning} />}
      </MapView>

      {/* Øverst: tid, rute og framdrift. Til høyre: kartlag og følg bilen. */}
      <View style={[styles.topp, { top: inn.top + 8 }]} pointerEvents="box-none">
        <View style={[styles.statuskort, flate, { borderRadius: radius.card }]}>
          <View style={styles.tidRad}>
            <View style={[styles.prikk, { backgroundColor: tilkoblet ? c.action : c.warn }]} />
            <Text style={[styles.tid, { color: c.text }]}>{visTid(tur.started_at, na)}</Text>
          </View>
          <Text style={{ color: c.muted, fontSize: 13 }}>
            {hjelper ? `Hjelper ${hjelper.navn} · ` : ""}
            {tur.route_name ?? "Uten rute"}
            {stops.length > 0 ? ` · ${ferdige} av ${stops.length} ferdig` : ""}
          </Text>
          {stops.length > 0 && (
            <View style={[styles.framdrift, { backgroundColor: c.raised }]}>
              <View style={{ height: 6, borderRadius: 3, backgroundColor: c.ok, width: `${Math.round((100 * ferdige) / stops.length)}%` }} />
            </View>
          )}
          {(!tilkoblet || ventende > 50) && (
            <Text style={{ color: c.warn, fontSize: 14, fontWeight: "600" }}>
              {tilkoblet ? `Sender … ${ventende} igjen` : `Ingen dekning · lagres og sendes når du har dekning${ventende > 0 ? ` (${ventende})` : ""}`}
            </Text>
          )}
          {gpsAdvarsel && <Text style={{ color: c.warn, fontSize: 14, fontWeight: "600" }}>{gpsAdvarsel}</Text>}
          {modus === "forgrunn" &&
            (erExpoGo ? (
              <Text style={{ color: c.muted, fontSize: 12 }}>Hold appen åpen (Expo Go)</Text>
            ) : (
              <Pressable accessibilityRole="button" onPress={() => void Linking.openSettings()} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
                <Text style={{ color: c.link, fontSize: 14, fontWeight: "600" }}>Sett posisjon til «Alltid», så turen registreres med skjermen av</Text>
              </Pressable>
            ))}
        </View>
        {/* Én samlet stripe, som i Apple Kart. */}
        {(!enkel || !folg) && <View style={[flate, { borderRadius: radius.card, overflow: "hidden" }]}>
          {!enkel && ikonknapp("lag", "Velg kartlag", () => setVisLag((v) => !v), visLag)}
          {/* Bare når kartet er flyttet, som i Apple Kart. */}
          {!folg && ikonknapp("folg", "Følg bilen", () => setFolg(true))}
          {!enkel && !paaOmradet && ikonknapp("sok", "Finn et sted", () => router.push("/steder"))}
          {!enkel && !paaOmradet && ikonknapp("pluss", "Nytt sted her", () => {
            if (!posisjon) return meld({ tekst: "Venter på GPS-signal", undertekst: "Prøv igjen om litt", tone: "venter", plass: "topp" });
            setVisLag(false);
            setNyttHer({ lat: posisjon.lat, lon: posisjon.lon });
          }, !!nyttHer)}
        </View>}
      </View>

      {visLag && (
        <View style={[styles.lagmeny, flate, { top: inn.top + 8, right: 12 + size.glove + 10, borderRadius: radius.card }]}>
          <Text style={[styles.overskrift, { color: c.muted }]}>Kartlag</Text>
          {kartlagListe.map((k) => (
            <Pressable
              key={k}
              accessibilityRole="radio"
              accessibilityState={{ selected: lag === k }}
              onPress={() => {
                setLag(k);
                setVisLag(false);
              }}
              style={[styles.lagvalg, { borderRadius: 12, minHeight: size.touchTarget }, lag === k && { backgroundColor: c.accentBg }]}
            >
              <Text style={{ color: c.text, fontSize: 15, fontWeight: lag === k ? "600" : "400" }}>{KARTLAG[k]?.navn}</Text>
              {lag === k && <Ikon navn="hake" farge={c.link} str={18} />}
            </Pressable>
          ))}
        </View>
      )}

      {!nyttHer && <HjelpSporsmal topp={inn.top + 8} />}

      {nyttHer && (
        <NyttSted
          her={nyttHer}
          ruteNavn={tur.route_id ? tur.route_name : null}
          steder={steder}
          onAvbryt={() => setNyttHer(null)}
          onLagre={async (s) => {
            await nyttSted(s);
            setNyttHer(null);
            meld({
              tekst: `Lagret: ${s.name}`,
              undertekst: tilkoblet ? undefined : "Lagret på telefonen, sendes når du har dekning",
              tone: tilkoblet ? "ok" : "venter",
              plass: "topp",
            });
          }}
        />
      )}

      {/* Bunnark: neste sted og hovedhandlingen. Skjult mens et nytt sted lagres. */}
      {!nyttHer && <View onLayout={(e) => setArkHoyde(e.nativeEvent.layout.height)} style={[styles.ark, { backgroundColor: c.surface, borderColor: c.line, borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, paddingBottom: Math.max(inn.bottom, 12) + 8 }]}>
        {kilde.kreditt && <Text style={[styles.kreditering, { color: c.text, backgroundColor: c.surface }]}>{kilde.kreditt}</Text>}
        {sporOm ? (
          <View style={styles.sporsmal}>
            <Text style={[styles.overskrift, { color: c.muted }]}>Du har kjørt videre</Text>
            <Text style={[styles.stedNavn, { color: c.text, marginBottom: 6 }]} numberOfLines={2}>Ferdig med {sporOm.sted.name}?</Text>
            {sporOmAndel != null && (
              <Text style={{ color: c.text, fontSize: 17, paddingHorizontal: 2, marginBottom: 6 }}>Omtrent {visAndel(sporOmAndel)} % av området er kjørt</Text>
            )}
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                glemSporsmal(sporOm.sted.site_id);
                ferdigMedSted(sporOm.sted, sporOm.at);
              }}
              style={({ pressed }) => [styles.hovedknapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.gloveButton, opacity: pressed ? 0.9 : 1 }]}
            >
              <Ikon navn="hake" farge={c.onAction} str={24} />
              <Text style={[styles.hovedTekst, { color: c.onAction }]}>Ja, ferdig</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => glemSporsmal(sporOm.sted.site_id)} style={[styles.hovedknapp, graa]}>
              <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>Nei, jeg skal tilbake</Text>
            </Pressable>
          </View>
        ) : enkel && neste ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Neste: ${neste.name}${avstandNeste != null ? `, ${visAvstand(avstandNeste)}` : ""}. Vis mer`}
            onPress={() => setApnet(true)}
            style={styles.iFart}
          >
            {posisjon && (
              <View style={[styles.pil, { backgroundColor: c.accentBg, transform: [{ rotate: `${Math.round(peiling(posisjon, neste) - sisteRetning.current)}deg` }] }]}>
                <Ikon navn="kjor" farge={c.link} str={38} fylt />
              </View>
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.avstand, { color: c.text }]}>{avstandNeste != null ? visAvstand(avstandNeste) : "Neste"}</Text>
              <Text style={{ color: c.text, fontSize: 22, fontWeight: "600" }} numberOfLines={1}>{neste.name}</Text>
            </View>
          </Pressable>
        ) : (
          <>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={visListe ? "Skjul stedene" : "Vis alle steder"}
          onPress={() => setVisListe((v) => !v)}
          style={styles.handtak}
          disabled={stops.length === 0}
        >
          <View style={[styles.handtakStrek, { backgroundColor: c.line }]} />
        </Pressable>

        <View style={styles.nesteRad}>
          <Pressable style={{ flex: 1, minWidth: 0 }} onPress={() => setVisListe((v) => !v)} disabled={stops.length === 0}>
            {neste ? (
              <>
                <Text style={[styles.overskrift, { color: c.link }]}>
                  {paaOmradet && dekker ? `Omtrent ${visAndel(andel)} % kjørt` : framme ? "Du er framme" : `Neste${avstandNeste != null ? ` · ${visAvstand(avstandNeste)}` : ""}`}
                </Text>
                <Text style={[styles.stedNavn, { color: c.text }]} numberOfLines={1}>{neste.name}</Text>
                {omrade && !omrade.siteId && dekker && (
                  <Text style={{ color: c.text, fontSize: 15, paddingHorizontal: 2 }} numberOfLines={2}>{omrade.navn ?? "Området her"}: omtrent {visAndel(andel)} % kjørt</Text>
                )}
                {!!merknad && (
                  <Text style={{ color: c.text, fontSize: 15, paddingHorizontal: 2 }} numberOfLines={2}>{merknad}</Text>
                )}
              </>
            ) : (
              <>
                <Text style={[styles.overskrift, { color: c.link }]}>{stops.length > 0 ? "Alle steder er ferdige" : "Tur uten rute"}</Text>
                <Text style={[styles.stedNavn, { color: c.text }]}>GPS registrerer turen</Text>
              </>
            )}
          </Pressable>
          {omrade && dekker && (paaOmradet || !omrade.siteId) && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Bredden du dekker er ${visTall(bredde)} meter. Trykk for å bytte`}
              onPress={byttBredde}
              style={[styles.kjor, graa]}
            >
              <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{visTall(bredde)} m bred</Text>
            </Pressable>
          )}
          {neste && !framme && !(omrade && !omrade.siteId) && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Kjør til ${neste.name}`}
              onPress={() => kjorHit(neste)}
              style={[styles.kjor, graa]}
            >
              <Ikon navn="kjor" farge={c.text} str={20} />
              <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>Kjør hit</Text>
            </Pressable>
          )}
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.aktiviteter}>
          {AKTIVITETER.map((a) => {
            const valgt = a.verdi === aktivitet;
            return (
              <Pressable
                key={a.verdi}
                accessibilityRole="radio"
                accessibilityState={{ selected: valgt }}
                accessibilityLabel={`Aktivitet: ${a.navn}`}
                onPress={() => void velgAktivitet(a.verdi)}
                style={[
                  styles.aktivitet,
                  graa,
                  valgt && { backgroundColor: c.accentBg },
                ]}
              >
                {valgt && <Ikon navn="hake" farge={c.text} str={16} />}
                <Text style={{ color: c.text, fontSize: 17, fontWeight: valgt ? "700" : "500" }}>{a.navn}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {visListe && stops.length > 0 && (
          <ScrollView style={{ maxHeight: 260 }} contentContainerStyle={{ gap: 6 }}>
            {stops.map((s) => {
              const gjort = s.status === "ferdig" || s.status === "hoppet_over";
              return (
                <View key={s.site_id} style={[styles.listeRad, graa]}>
                  <View style={[styles.prikk, { backgroundColor: markorFarge(s), borderWidth: 1, borderColor: c.line }]} />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gjort ? s.name : `Ta ${s.name} nå`}
                    disabled={gjort}
                    onPress={() => {
                      setValgtSted(s.site_id);
                      setVisListe(false);
                    }}
                    style={{ flex: 1, minWidth: 0, minHeight: size.glove, justifyContent: "center" }}
                  >
                    <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }} numberOfLines={1}>{s.name}</Text>
                    <Text style={{ color: c.muted, fontSize: 13 }}>
                      {s === neste ? "Nå" : STATUSTEKST[s.status]}
                      {s.colleague ? ` av ${s.colleague}` : ""}
                    </Text>
                  </Pressable>
                  {/* Det kollegaen har markert, kan bare hen angre. */}
                  {!s.colleague && (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => void settStatus(s.site_id, gjort ? null : "hoppet_over")}
                      style={[styles.liteKnapp, { minHeight: size.glove }]}
                    >
                      <Text style={{ color: c.link, fontSize: 15, fontWeight: "600" }}>{gjort ? "Angre" : "Hopp over"}</Text>
                    </Pressable>
                  )}
                </View>
              );
            })}
          </ScrollView>
        )}

        {neste ? (
          <>
            <Pressable
              accessibilityRole="button"
              onPress={() => ferdigMedSted(neste)}
              style={({ pressed }) => [styles.hovedknapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.gloveButton, opacity: pressed ? 0.9 : 1 }]}
            >
              <Ikon navn="hake" farge={c.onAction} str={24} />
              <Text style={[styles.hovedTekst, { color: c.onAction }]}>Ferdig med stedet</Text>
            </Pressable>
            <HoldKnapp
              tekst="Avslutt turen"
              holdTekst={igjen > 0 ? `Hold inne · ${igjen} ${igjen === 1 ? "sted" : "steder"} er ikke ferdig` : "Hold inne"}
              onFerdig={() => void avsluttTuren()}
            />
          </>
        ) : (
          <HoldKnapp variant="hoved" ikon="stopp" tekst="Avslutt turen" holdTekst="Hold inne for å avslutte" onFerdig={() => void avsluttTuren()} />
        )}
          </>
        )}
      </View>}
    </View>
  );
}

const styles = StyleSheet.create({
  topp: { position: "absolute", left: 12, right: 12, flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 10 },
  statuskort: { paddingVertical: 10, paddingHorizontal: 14, gap: 2, flexShrink: 1 },
  tidRad: { flexDirection: "row", alignItems: "center", gap: 8 },
  prikk: { width: 10, height: 10, borderRadius: 5 },
  framdrift: { height: 6, borderRadius: 3, marginTop: 6, overflow: "hidden", minWidth: 160 },
  tid: { fontSize: 24, fontWeight: "700", fontVariant: ["tabular-nums"] },
  ikonknapp: { alignItems: "center", justifyContent: "center" },
  lagmeny: { position: "absolute", width: 180, padding: 8, gap: 4 },
  lagvalg: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 10 },
  overskrift: { fontSize: 15, fontWeight: "600", paddingHorizontal: 2 },
  ark: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 16, gap: 14, borderTopWidth: StyleSheet.hairlineWidth },
  kreditering: { position: "absolute", top: -26, left: 8, fontSize: 11, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: "hidden" },
  handtak: { alignSelf: "center", paddingTop: 10, paddingHorizontal: 24, paddingBottom: 2 },
  handtakStrek: { width: 40, height: 5, borderRadius: 3 },
  nesteRad: { flexDirection: "row", alignItems: "center", gap: 12 },
  stedNavn: { fontSize: 26, fontWeight: "700", letterSpacing: -0.5 },
  listeRad: { flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 12 },
  aktiviteter: { gap: 8 },
  aktivitet: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14 },
  kjor: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14 },
  sporsmal: { paddingTop: 20, gap: 10 },
  iFart: { flexDirection: "row", alignItems: "center", gap: 16, paddingTop: 20, paddingBottom: 6 },
  pil: { width: 76, height: 76, borderRadius: 38, alignItems: "center", justifyContent: "center" },
  avstand: { fontSize: 44, fontWeight: "700", letterSpacing: -1.2, fontVariant: ["tabular-nums"] },
  liteKnapp: { justifyContent: "center", paddingHorizontal: 14 },
  hovedknapp: { flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" },
  hovedTekst: { fontSize: 21, fontWeight: "600" },
  stedPrikk: { width: 18, height: 18, borderRadius: 9, borderWidth: 3 },
  stedPrikkNeste: { width: 24, height: 24, borderRadius: 12, borderWidth: 4 },
});
