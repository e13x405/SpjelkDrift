// «Tur pågår»: kart i fullskjerm med veien til neste sted. Én hovedhandling: «Ferdig».
// Arket nederst er lite, så kartet får plassen. Bytte av aktivitet, stedslisten og «Avslutt turen» ligger i arket
// når det åpnes med knappen til venstre for hovedknappen.
// Inne på et tegnet område (parkeringsplass) står kartet i ro og viser omtrent hvor bilen har kjørt.
// I fart vises bare det som kan leses på et øyekast: hvor langt det er, hvilken vei, og navnet på stedet.
import * as Haptics from "expo-haptics";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { Redirect, router } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import MapView, { Marker, Polyline, UrlTile } from "react-native-maps";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AvsluttOversikt } from "../components/AvsluttOversikt";
import { BilMarkor, GLI_MS } from "../components/BilMarkor";
import { hentBilde } from "../components/Bilder";
import { HoldKnapp } from "../components/HoldKnapp";
import { HjelpSporsmal } from "../components/HjelpSporsmal";
import { OmradeTegning } from "../components/OmradeTegning";
import { RuteTegning } from "../components/RuteTegning";
import { MerkPunkt } from "../components/MerkPunkt";
import { NyttSted } from "../components/NyttSted";
import { StedPunkter } from "../components/StedPunkter";
import { Ikon, type IkonNavn } from "../components/Ikon";
import { DekningMerke, GpsMerke, type GpsStatus } from "../components/NettBanner";
import { PosisjonVarsel } from "../components/PosisjonVarsel";
import { erExpoGo } from "../lib/gps";
import { lagreTurbilde, slettTurbilde } from "../lib/kjerne";
import { meld } from "../lib/melding";
import { hvaErFeil, useTilgang } from "../lib/posisjonstilgang";
import { kjorHit } from "../lib/veibeskrivelse";
import { useKartPosisjon } from "../lib/kartposisjon";
import { erFramme, forlatt, kamera, peiling, stedetHer, tilSted, type Opphold } from "../lib/kjoring";
import { lagOmrader, omradeKamera } from "../lib/omrade";
import { synkNa } from "../lib/synk";
import { useKjorer } from "../lib/useKjorer";
import { useOmrade } from "../lib/useOmrade";
import { useVei } from "../lib/useVei";
import { langs, veiKamera } from "../lib/vei";
import { lesMellomlager, spor, vedEndring } from "../lib/lager";
import { AKTIVITETER, GRUNNER, type Rute, type Stopp } from "../lib/sesongdrift";
import { forklaringer, naermesteSted, punkterRundt, punktType, VIS_KODE_M, type PunktType } from "../lib/stedsinfo";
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

/** Så bredt tegnes sporet på området (m), før usikkerheten i GPS-en. */
const SPORBREDDE_M = 3;
/** Aktivitetene som skal dekke hele området. */
const DEKKER = ["broyting", "stroing", "hovling"];

function visAvstand(m: number) {
  return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace(".", ",")} km`;
}

const tilKart = (p: { lat: number; lon: number }) => ({ latitude: p.lat, longitude: p.lon });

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
  const { tur, steder, ventende, tilkoblet, modus, avslutt, settStatus, aktivitet, velgAktivitet, aktivitetFra, nyttSted, merkPunkt, portkoder, valgtSted, velgSted: setValgtSted, hjelper } = useTur();
  const { tilgang } = useTilgang();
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
  // Stedene som ikke var markert da sjåføren ville avslutte. Null når oversikten ikke vises.
  const [umarkerte, setUmarkerte] = useState<string[] | null>(null);
  // Hvor bilen sto da sjåføren trykket «Nytt sted», så punktet ikke flytter seg mens navnet skrives.
  const [nyttHer, setNyttHer] = useState<{ lat: number; lon: number } | null>(null);
  // Det samme når noe skal merkes: der bilen sto da knappen ble trykket.
  const [merkHer, setMerkHer] = useState<{ lat: number; lon: number; sted: { id: string; name: string }; svakGps: boolean } | null>(null);
  const [na, setNa] = useState(Date.now());
  const { height: skjermHoyde, width: skjermBredde } = useWindowDimensions();
  const [arkHoyde, setArkHoyde] = useState(0);
  // Feltet øverst vokser når dekningen er borte, så kartet må vite hvor høyt det er.
  const [kortHoyde, setKortHoyde] = useState(70);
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

  const omrader = useMemo(() => lagOmrader(tur?.stops ?? [], steder, ruteTegning), [tur?.stops, steder, ruteTegning]);
  const { omrade, kjort } = useOmrade(tur?.id, omrader, posisjon, aktivitetFra);
  const dekker = DEKKER.includes(aktivitet);
  // Så mye kan GPS-en bomme. Telefonen er ofte for optimistisk, så aldri under 3 m.
  const bommerM = Math.min(Math.max(Math.round(posisjon?.noyaktighet ?? 5), 3), 20);
  // Meter per punkt på skjermen, så sporet på kartet får riktig bredde.
  const [mPerPunkt, setMPerPunkt] = useState(0.5);
  // GPS-status. Kartet flytter ikke prikken av små utslag når bilen står, så «mistet» gjelder
  // bare når bilen var i fart sist og det har gått over et minutt.
  const gps: GpsStatus = !posisjon
    ? "soker"
    : (posisjon.fart ?? 0) >= 2 && na - posisjon.t > 60_000
      ? "borte"
      : posisjon.noyaktighet > 25
        ? "svak"
        : "god";
  // Merket sier hvordan det står til. Teksten vises bare når sjåføren kan gjøre noe med det.
  // Er posisjonen feil innstilt, sier PosisjonVarsel fra om det i stedet.
  const gpsAdvarsel = gps === "borte" && !(tilgang && hvaErFeil(tilgang)) ? "Sjekk at posisjon er på og at appen får kjøre i bakgrunnen." : null;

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
    setUmarkerte(null);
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
  const framme = !!neste && !!posisjon && erFramme(posisjon, neste);
  const vei = useVei(posisjon, framme ? null : neste);
  /** Veien som tegnes. Uten veitjenesten eller dekning er det en rett, stiplet linje. */
  const linje = useMemo(
    () => (!neste || !posisjon || framme ? null : (vei?.vei ?? [{ lat: posisjon.lat, lon: posisjon.lon }, { lat: neste.lat, lon: neste.lon }])),
    [vei, posisjon, neste?.site_id, framme],
  );
  // Langs veien når vi har den, ellers i luftlinje.
  const avstandNeste = vei?.m ?? (neste && posisjon ? tilSted(posisjon, neste) : null);
  /** Bilen er inne på området til stedet arket viser. */
  const paaOmradet = !!omrade && !!neste && omrade.siteId === neste.site_id;

  // Før sjåføren har kjørt i vei mot stedet, viser kartet hele veien dit. Etterpå følger det bilen.
  const [paaVei, setPaaVei] = useState<string | null>(null);
  useEffect(() => {
    if (kjorer && neste) setPaaVei(neste.site_id);
  }, [kjorer, neste?.site_id]);
  const oversikt = !!linje && paaVei !== neste?.site_id;

  const sisteRetning = useRef(0);
  useEffect(() => {
    // Som i Apple Maps: kartet følger bilen og snur seg etter kjøreretningen. Kameraet glir like lenge
    // som pilen, så de holder følge.
    if (retning != null) sisteRetning.current = retning;
    if (!folg || !posisjon) return;
    const skjerm = { hoyde: skjermHoyde, bredde: skjermBredde, topp: inn.top + 8 + kortHoyde, ark: arkHoyde };
    const k = omrade
      ? omradeKamera(omrade.flater, posisjon, skjerm)
      : oversikt && linje
        ? veiKamera(linje, skjerm)
        : kamera(posisjon, sisteRetning.current, kjorer ? (posisjon.fart ?? 0) : 0, skjerm);
    setMPerPunkt(k.mPerPunkt);
    const { mPerPunkt: _, ...mot } = k;
    kart.current?.animateCamera(mot, { duration: GLI_MS });
  }, [folg, posisjon, retning, kjorer, omrade, oversikt, linje, arkHoyde, kortHoyde, skjermHoyde, skjermBredde]);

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

  // Stedet som nettopp ble hoppet over. Det er allerede lagret; grunnen er frivillig, så spørsmålet går bort av seg selv.
  const [hoppet, setHoppet] = useState<{ sted: Stopp; at: number } | null>(null);
  useEffect(() => {
    if (!hoppet) return;
    if (kjorer) return setHoppet(null);
    const id = setTimeout(() => setHoppet(null), 15_000);
    return () => clearTimeout(id);
  }, [hoppet, kjorer]);

  /** I fart, på vei til neste sted: bare det viktigste. */
  const enkel = kjorer && !framme && !omrade && !apnet && !!neste;
  // Notatet, forklaringene og portkoden vises der jobben gjøres. Koden litt før, for porten kan stå et stykke unna.
  const nesteSted = neste ? steder.find((s) => s.id === neste.site_id) : undefined;
  const merknad = [nesteSted?.note, forklaringer(nesteSted)].filter(Boolean).join(" · ");
  const naer = !!neste && !!posisjon && tilSted(posisjon, neste) <= VIS_KODE_M;
  const portkode = neste && (naer || visListe) ? portkoder[neste.site_id] : undefined;
  const punkter = posisjon ? punkterRundt(posisjon, steder) : [];
  // Punkter fra vegdatabanken skal krediteres der de vises (NLOD).
  const kreditt = [kilde.kreditt, punkter.some((p) => p.nvdb_id) && "NVDB, Statens vegvesen (NLOD)"].filter(Boolean).join(" · ");

  if (!tur) return <Redirect href="/" />;

  /** «Ferdig» med Angre i beskjeden, så et feiltrykk med hansker lett rettes. */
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
  function hoppOver(s: Stopp) {
    const at = Date.now();
    void settStatus(s.site_id, "hoppet_over", at);
    if (valgtSted === s.site_id) setValgtSted(null);
    setVisListe(false);
    // I fart spør vi ikke om noe.
    if (!kjorer) return setHoppet({ sted: s, at });
    meld({ tekst: `Hoppet over: ${s.name}`, tone: tilkoblet ? "ok" : "venter", plass: "topp", valg: { tekst: "Angre", gjor: () => void settStatus(s.site_id, null) } });
  }
  const igjen = stops.length - ferdige;
  const aktivitetNavn = AKTIVITETER.find((a) => a.verdi === aktivitet)?.navn ?? "Mer";

  /** Er noen steder ikke markert, vises de først, så ingen blir glemt. Hjelperen svarer bare for steder bilen var på. */
  function villAvslutte() {
    const uten = gjenstar.filter((s) => !hjelper || s.status === "besokt");
    if (uten.length === 0) return void avsluttTuren();
    setVisListe(false);
    setUmarkerte(uten.map((s) => s.site_id));
  }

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

  function nyttStedHer() {
    if (!posisjon) return meld({ tekst: "Venter på GPS-signal", undertekst: "Prøv igjen om litt", tone: "venter", plass: "topp" });
    setVisListe(false);
    setNyttHer({ lat: posisjon.lat, lon: posisjon.lon });
  }

  function merkNoeHer() {
    if (!posisjon) return meld({ tekst: "Venter på GPS-signal", undertekst: "Prøv igjen om litt", tone: "venter", plass: "topp" });
    // Et sted som nettopp er lagret på turen, er ikke i stedslisten før det er sendt.
    const alle = [...steder, ...stops.map((s) => ({ id: s.site_id, name: s.name, lat: s.lat, lon: s.lon }))];
    const paa = (framme || paaOmradet) && neste ? { id: neste.site_id, name: neste.name } : naermesteSted(posisjon, alle);
    if (!paa) return meld({ tekst: "Ingen steder i nærheten", undertekst: "Lagre stedet først med «Nytt sted»", tone: "venter", plass: "topp" });
    setVisListe(false);
    setMerkHer({ lat: posisjon.lat, lon: posisjon.lon, sted: { id: paa.id, name: paa.name }, svakGps: posisjon.noyaktighet > 25 });
  }

  async function merk(kind: PunktType) {
    if (!merkHer) return;
    setMerkHer(null);
    const angre = await merkPunkt(merkHer.sted.id, kind, merkHer);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    meld({
      tekst: `Merket: ${punktType(kind).navn}`,
      undertekst: tilkoblet ? merkHer.sted.name : "Lagret på telefonen, sendes når du har dekning",
      tone: tilkoblet ? "ok" : "venter",
      plass: "topp",
      valg: { tekst: "Angre", gjor: () => void angre() },
    });
  }

  /**
   * Bildet hører til stedet bilen står på, også når det nettopp er markert ferdig. Er bilen ikke framme noe sted,
   * er det tatt underveis: å gjette på neste sted kunne sendt bildet til feil kunde.
   */
  async function taBilde() {
    if (!tur) return;
    // Stedet leses før kameraet åpnes, så det ikke skifter mens bildet tas.
    const alle = stops.map((s) => ({ ...s, flater: omrader.find((o) => o.siteId === s.site_id)?.flater }));
    const sted = framme ? neste : posisjon && posisjon.noyaktighet <= 50 ? stedetHer(posisjon, alle) : undefined;
    const fil = await hentBilde(true);
    if (!fil) return;
    const id = await lagreTurbilde(tur.id, sted?.site_id ?? null, fil);
    setVisListe(false);
    void synkNa();
    meld({
      tekst: sted ? `Bilde lagret: ${sted.name}` : "Bilde lagret uten sted",
      undertekst: tilkoblet ? undefined : "Lagret på telefonen, sendes når du har dekning",
      tone: tilkoblet ? "ok" : "venter",
      plass: "topp",
      valg: { tekst: "Angre", gjor: () => void slettTurbilde(id).then(synkNa) },
    });
  }

  const markorFarge = (s: Stopp) =>
    s.status === "ferdig" ? c.ok : s.status === "hoppet_over" ? c.muted : s.status === "besokt" ? c.action : c.surface;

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
        <RuteTegning dempet={!!linje} veier={omrade ? ruteTegning.filter((v) => v.id !== omrade.veiId) : ruteTegning} />
        {omrade && <OmradeTegning omrade={omrade} kjort={dekker ? kjort : []} bredde={SPORBREDDE_M / mPerPunkt} usikkert={bommerM / mPerPunkt} />}
        {!omrade && sporet.length > 1 && <Polyline coordinates={sporet} strokeColor={c.ok + "66"} strokeWidth={5} lineCap="round" lineJoin="round" />}
        {/* Veien til neste sted er det tydeligste på kartet. */}
        {linje && !omrade && (
          <>
            {vei && <Polyline coordinates={linje.map(tilKart)} strokeColor={c.onAction} strokeWidth={12} lineCap="round" lineJoin="round" zIndex={3} />}
            <Polyline coordinates={linje.map(tilKart)} strokeColor={c.action} strokeWidth={vei ? 8 : 5} lineDashPattern={vei ? undefined : [10, 10]} lineCap="round" lineJoin="round" zIndex={4} />
          </>
        )}
        {neste && linje && !omrade && (
          <Marker key={`neste-${neste.site_id}-${scheme}`} coordinate={{ latitude: neste.lat, longitude: neste.lon }} anchor={{ x: 0.5, y: 1 }} centerOffset={{ x: 0, y: -31 }} tracksViewChanges={false} zIndex={8}>
            <View style={styles.skilt}>
              <Text style={[styles.skiltTekst, { color: c.onAction, backgroundColor: c.action, borderColor: c.onAction }]} numberOfLines={1}>{neste.name}</Text>
              <View style={[styles.skiltPinne, { backgroundColor: c.onAction }]} />
              <View style={[styles.skiltFot, { backgroundColor: c.action, borderColor: c.onAction }]} />
            </View>
          </Marker>
        )}
        {stops.filter((s) => s.site_id !== neste?.site_id || !linje || !!omrade).map((s) => (
          <Marker
            key={`${s.site_id}-${s.status}`}
            coordinate={{ latitude: s.lat, longitude: s.lon }}
            title={s.name}
            description={STATUSTEKST[s.status]}
            anchor={{ x: 0.5, y: 0.5 }}
            tracksViewChanges={false}
          >
            <View
              style={[
                styles.stedPrikk,
                { backgroundColor: markorFarge(s), borderColor: s.status === "venter" ? c.muted : c.bg },
              ]}
            />
          </Marker>
        ))}
        <StedPunkter punkter={punkter} />
        {posisjon && <BilMarkor pos={posisjon} retning={retning} />}
      </MapView>

      {/* Øverst: tid og hvor mange steder som er ferdige. Til høyre: kartlag og følg bilen. */}
      <View style={[styles.topp, { top: inn.top + 8 }]} pointerEvents="box-none">
        <View onLayout={(e) => setKortHoyde(e.nativeEvent.layout.height)} style={[styles.statuskort, flate, { borderRadius: radius.card }, !tilkoblet && { backgroundColor: c.warnBg, borderColor: c.warn }]}>
          <View style={styles.tidRad}>
            <Text style={[styles.tid, { color: c.text }]}>{visTid(tur.started_at, na)}</Text>
            {stops.length > 0 && <Text style={{ color: c.text, fontSize: 17, fontWeight: "500" }}>{ferdige} av {stops.length}</Text>}
          </View>
          <View style={styles.merker}>
            <DekningMerke />
            <GpsMerke status={gps} />
          </View>
          {!tilkoblet && <Text style={{ color: c.text, fontSize: 15 }}>Alt lagres på telefonen</Text>}
          {tilkoblet && ventende > 50 && <Text style={{ color: c.muted, fontSize: 14 }}>Sender … {ventende} igjen</Text>}
          {gpsAdvarsel && <Text style={{ color: c.warn, fontSize: 14, fontWeight: "600" }}>{gpsAdvarsel}</Text>}
          {modus === "forgrunn" && erExpoGo && <Text style={{ color: c.muted, fontSize: 12 }}>Hold appen åpen (Expo Go)</Text>}
          <PosisjonVarsel tilgang={tilgang} liten />
        </View>
        {/* Én samlet stripe, som i Apple Kart. */}
        {(!enkel || !folg) && <View style={[flate, { borderRadius: radius.card, overflow: "hidden" }]}>
          {!enkel && ikonknapp("lag", "Velg kartlag", () => setVisLag((v) => !v), visLag)}
          {/* Bare når kartet er flyttet, som i Apple Kart. */}
          {!folg && ikonknapp("folg", "Følg bilen", () => setFolg(true))}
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

      {!nyttHer && !merkHer && <HjelpSporsmal topp={inn.top + 8} />}

      {merkHer && <MerkPunkt stedNavn={merkHer.sted.name} svakGps={merkHer.svakGps} onVelg={(k) => void merk(k)} onAvbryt={() => setMerkHer(null)} />}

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

      {/* Bunnark: neste sted og hovedhandlingen. Skjult mens et nytt sted lagres eller noe merkes. */}
      {!nyttHer && !merkHer && <View onLayout={(e) => setArkHoyde(e.nativeEvent.layout.height)} style={[styles.ark, { backgroundColor: c.surface, borderColor: c.line, borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, paddingBottom: Math.max(inn.bottom, 12) + 8 }]}>
        {!!kreditt && <Text style={[styles.kreditering, { color: c.text, backgroundColor: c.surface }]}>{kreditt}</Text>}
        {omrade && dekker && (
          <Text style={[styles.omtrentlig, { color: c.text, backgroundColor: c.surface }]}>Omtrentlig · GPS ± {bommerM} m</Text>
        )}
        {sporOm && !hoppet ? (
          <View style={styles.sporsmal}>
            <Text style={[styles.overskrift, { color: c.muted }]}>Du har kjørt videre</Text>
            <Text style={[styles.stedNavn, { color: c.text, marginBottom: 6 }]} numberOfLines={2}>Ferdig med {sporOm.sted.name}?</Text>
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
        ) : hoppet ? (
          <View style={styles.sporsmal}>
            <Text style={[styles.overskrift, { color: c.muted }]}>Hoppet over {hoppet.sted.name}</Text>
            <Text style={[styles.stedNavn, { color: c.text, marginBottom: 6 }]}>Hvorfor? (valgfritt)</Text>
            <View style={styles.grunner}>
              {GRUNNER.map((g) => (
                <Pressable
                  key={g.verdi}
                  accessibilityRole="button"
                  onPress={() => {
                    void settStatus(hoppet.sted.site_id, "hoppet_over", hoppet.at, g.verdi);
                    setHoppet(null);
                    meld({ tekst: `Hoppet over: ${hoppet.sted.name}`, undertekst: g.navn, tone: tilkoblet ? "ok" : "venter", plass: "topp" });
                  }}
                  style={[styles.grunn, graa]}
                >
                  <Text style={[styles.halvTekst, { color: c.text }]}>{g.navn}</Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.knapperad}>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void settStatus(hoppet.sted.site_id, null);
                  setHoppet(null);
                }}
                style={[styles.del, { minHeight: size.glove }]}
              >
                <Text style={[styles.halvTekst, { color: c.link }]}>Angre</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => setHoppet(null)} style={[styles.del, { minHeight: size.glove }]}>
                <Text style={[styles.halvTekst, { color: c.link }]}>Uten grunn</Text>
              </Pressable>
            </View>
          </View>
        ) : enkel && neste ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Neste: ${neste.name}${avstandNeste != null ? `, ${visAvstand(avstandNeste)}` : ""}. Vis mer`}
            onPress={() => setApnet(true)}
            style={styles.iFart}
          >
            {posisjon && (
              <View style={[styles.pil, { backgroundColor: c.accentBg, transform: [{ rotate: `${Math.round(peiling(posisjon, vei ? langs(vei.vei, 60) : neste) - sisteRetning.current)}deg` }] }]}>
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
          accessibilityLabel={visListe ? "Lukk" : "Vis mer"}
          onPress={() => setVisListe((v) => !v)}
          style={styles.handtak}
        >
          <View style={[styles.handtakStrek, { backgroundColor: c.line }]} />
        </Pressable>

        <View style={styles.nesteRad}>
          <Pressable style={{ flex: 1, minWidth: 0 }} onPress={() => setVisListe((v) => !v)}>
            {neste ? (
              <>
                <Text style={[styles.overskrift, { color: c.link }]}>
                  {framme ? "Du er framme" : `Neste${avstandNeste != null ? ` · ${visAvstand(avstandNeste)}` : ""}`}
                </Text>
                <Text style={[styles.stedNavn, { color: c.text }]} numberOfLines={1}>{neste.name}</Text>
                {!!portkode && (
                  <Text style={{ color: c.text, fontSize: 20, fontWeight: "700", paddingHorizontal: 2, fontVariant: ["tabular-nums"] }} numberOfLines={1}>
                    Portkode {portkode}
                  </Text>
                )}
                {!!merknad && (framme || visListe) && (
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
          {neste && !framme && (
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
          {/* Framme trengs ikke «Kjør hit», så kameraet får plassen. Ellers ligger det under «Bytt og mer». */}
          {(!neste || framme) && (
            <Pressable accessibilityRole="button" accessibilityLabel="Ta bilde" onPress={() => void taBilde()} style={[styles.kjor, graa]}>
              <Ikon navn="kamera" farge={c.text} str={24} />
              <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>Bilde</Text>
            </Pressable>
          )}
        </View>

        {visListe && (
          <Text style={{ color: c.muted, fontSize: 15, paddingHorizontal: 2 }}>
            {hjelper ? `Hjelper ${hjelper.navn} · ` : ""}{tur.route_name ?? "Uten rute"}
          </Text>
        )}
        {visListe && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.aktiviteter}>
          {AKTIVITETER.map((a) => {
            const valgt = a.verdi === aktivitet;
            return (
              <Pressable
                key={a.verdi}
                accessibilityRole="radio"
                accessibilityState={{ selected: valgt }}
                accessibilityLabel={`Aktivitet: ${a.navn}`}
                onPress={() => {
                  void velgAktivitet(a.verdi);
                  setVisListe(false);
                }}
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
        </ScrollView>}

        {visListe && (
          <View style={styles.knapperad}>
            {neste && !framme && !kjorer && (
              <Pressable accessibilityRole="button" accessibilityLabel="Ta bilde" onPress={() => void taBilde()} style={[styles.del, graa]}>
                <Ikon navn="kamera" farge={c.text} str={22} />
                <Text style={[styles.delTekst, { color: c.text }]}>Bilde</Text>
              </Pressable>
            )}
            <Pressable accessibilityRole="button" accessibilityLabel="Finn et sted" onPress={() => router.push("/steder")} style={[styles.del, graa]}>
              <Ikon navn="sok" farge={c.text} str={22} />
              <Text style={[styles.delTekst, { color: c.text }]}>Finn sted</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Nytt sted her" onPress={nyttStedHer} style={[styles.del, graa]}>
              <Ikon navn="pluss" farge={c.text} str={22} />
              <Text style={[styles.delTekst, { color: c.text }]}>Nytt sted</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Merk kum, kant, hinder eller snøplass her" onPress={merkNoeHer} style={[styles.del, graa]}>
              <Ikon navn="kum" farge={c.text} str={22} />
              <Text style={[styles.delTekst, { color: c.text }]}>Merk her</Text>
            </Pressable>
          </View>
        )}

        {visListe && stops.length > 0 && (
          <ScrollView style={{ maxHeight: 200 }} contentContainerStyle={{ gap: 6 }}>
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
                      {s.site_id === neste?.site_id ? "Nå" : STATUSTEKST[s.status]}
                      {s.colleague ? ` av ${s.colleague}` : ""}
                      {s.skip_reason ? ` · ${GRUNNER.find((g) => g.verdi === s.skip_reason)?.navn}` : ""}
                    </Text>
                  </Pressable>
                  {/* Det kollegaen har markert, kan bare hen angre. */}
                  {!s.colleague && (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => (gjort ? void settStatus(s.site_id, null) : hoppOver(s))}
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

        <View style={styles.knapperad}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={visListe ? "Lukk" : `${aktivitetNavn}. Bytt aktivitet, se stedene eller avslutt turen`}
            accessibilityState={{ expanded: visListe }}
            onPress={() => setVisListe((v) => !v)}
            style={[styles.mer, graa, { minHeight: size.gloveButton }]}
          >
            <Text style={[styles.halvTekst, { color: c.text }]} numberOfLines={1}>{visListe ? "Lukk" : aktivitetNavn}</Text>
            {!visListe && <Text style={{ color: c.muted, fontSize: 13 }}>Bytt og mer</Text>}
          </Pressable>
          <View style={{ flex: 1 }}>
            {neste ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Ferdig med stedet"
                onPress={() => ferdigMedSted(neste)}
                style={({ pressed }) => [styles.hovedknapp, { backgroundColor: c.action, borderRadius: radius.control, minHeight: size.gloveButton, opacity: pressed ? 0.9 : 1 }]}
              >
                <Ikon navn="hake" farge={c.onAction} str={24} />
                <Text style={[styles.hovedTekst, { color: c.onAction }]}>Ferdig</Text>
              </Pressable>
            ) : (
              <HoldKnapp variant="hoved" ikon="stopp" tekst="Avslutt turen" holdTekst="Hold inne for å avslutte" onFerdig={villAvslutte} />
            )}
          </View>
        </View>
        {visListe && neste && (
          <HoldKnapp
            tekst="Avslutt turen"
            holdTekst={igjen > 0 ? `Hold inne · ${igjen} ${igjen === 1 ? "sted" : "steder"} er ikke ferdig` : "Hold inne"}
            onFerdig={villAvslutte}
          />
        )}
          </>
        )}
      </View>}

      {umarkerte && (
        <AvsluttOversikt
          steder={stops.filter((s) => umarkerte.includes(s.site_id))}
          onMarker={(s, status) => void settStatus(s.site_id, status, status === "ferdig" && s.left_at ? Date.parse(s.left_at) : undefined)}
          onFortsett={() => setUmarkerte(null)}
          onAvslutt={() => void avsluttTuren()}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  topp: { position: "absolute", left: 12, right: 12, flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 10 },
  statuskort: { paddingVertical: 10, paddingHorizontal: 14, gap: 2, flexShrink: 1 },
  tidRad: { flexDirection: "row", alignItems: "center", gap: 8 },
  prikk: { width: 10, height: 10, borderRadius: 5 },
  tid: { fontSize: 24, fontWeight: "700", fontVariant: ["tabular-nums"] },
  merker: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 14, rowGap: 2 },
  ikonknapp: { alignItems: "center", justifyContent: "center" },
  lagmeny: { position: "absolute", width: 180, padding: 8, gap: 4 },
  lagvalg: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 10 },
  overskrift: { fontSize: 15, fontWeight: "600", paddingHorizontal: 2 },
  ark: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 16, gap: 12, borderTopWidth: StyleSheet.hairlineWidth },
  kreditering: { position: "absolute", top: -26, left: 8, fontSize: 11, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: "hidden" },
  omtrentlig: { position: "absolute", top: -36, right: 12, fontSize: 14, fontWeight: "600", paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10, overflow: "hidden" },
  handtak: { alignSelf: "center", paddingTop: 10, paddingHorizontal: 24, paddingBottom: 2 },
  handtakStrek: { width: 40, height: 5, borderRadius: 3 },
  nesteRad: { flexDirection: "row", alignItems: "center", gap: 12 },
  stedNavn: { fontSize: 26, fontWeight: "700", letterSpacing: -0.5 },
  listeRad: { flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 12 },
  aktiviteter: { gap: 8 },
  knapperad: { flexDirection: "row", gap: 10 },
  del: { flex: 1, gap: 4, alignItems: "center", justifyContent: "center" },
  delTekst: { fontSize: 15, fontWeight: "600" },
  halvTekst: { fontSize: 17, fontWeight: "600" },
  mer: { alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  skilt: { alignItems: "center", maxWidth: 220 },
  skiltTekst: { fontSize: 17, fontWeight: "700", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12, borderWidth: 2, overflow: "hidden" },
  skiltPinne: { width: 3, height: 10 },
  skiltFot: { width: 18, height: 18, borderRadius: 9, borderWidth: 3 },
  aktivitet: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14 },
  kjor: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14 },
  grunner: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  grunn: { flexGrow: 1, flexBasis: "45%", alignItems: "center", justifyContent: "center" },
  sporsmal: { paddingTop: 20, gap: 10 },
  iFart: { flexDirection: "row", alignItems: "center", gap: 16, paddingTop: 20, paddingBottom: 6 },
  pil: { width: 76, height: 76, borderRadius: 38, alignItems: "center", justifyContent: "center" },
  avstand: { fontSize: 44, fontWeight: "700", letterSpacing: -1.2, fontVariant: ["tabular-nums"] },
  liteKnapp: { justifyContent: "center", paddingHorizontal: 14 },
  hovedknapp: { flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" },
  hovedTekst: { fontSize: 21, fontWeight: "600" },
  stedPrikk: { width: 18, height: 18, borderRadius: 9, borderWidth: 3 },
});
