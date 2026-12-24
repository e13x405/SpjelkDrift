// Ett kart i fullskjerm, før, under og etter turen. Uten tur viser det hele ruten i ro, med rutenavnet øverst
// og «Brøyt» og «Strø» nederst (StartArk). Bytte av rute og andre jobber åpnes over kartet (StartSider).
// Når turen starter, zoomer det samme kartet inn på bilen og viser veien til neste sted.
// Det er ingen meny. Appen spør selv når bilen kjører fra et sted, aktiviteten velges før turen starter, og
// kamera og pluss ligger på kartet. Arket nederst er lavt; dratt opp viser det søk, stedene og «Avslutt turen».
// Inne på et tegnet område (parkeringsplass) står kartet i ro og viser omtrent hvor bilen har kjørt.
// I fart vises bare det som kan leses på et øyekast: hvor langt det er, hvilken vei, og navnet på stedet.
import * as Haptics from "expo-haptics";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { router } from "expo-router";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Switch, Text, useWindowDimensions, View } from "react-native";
import MapView, { Marker, Polygon, Polyline, UrlTile } from "react-native-maps";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AvsluttOversikt } from "./AvsluttOversikt";
import { BilMarkor } from "./BilMarkor";
import { AvvikBilde, type NyttAvvik } from "./AvvikBilde";
import { AvvikMerker } from "./AvvikMerker";
import { Knapp } from "./Knapp";
import { Logo } from "./Logo";
import { HoldKnapp } from "./HoldKnapp";
import { HjelpSporsmal } from "./HjelpSporsmal";
import { OmradeTegning } from "./OmradeTegning";
import { rutepunkter as punkterFor } from "./RuteBilde";
import { RuteTegning, tegningspunkter } from "./RuteTegning";
import { MyktArk } from "./MyktArk";
import { MerkPunkt } from "./MerkPunkt";
import { NyttSted } from "./NyttSted";
import { Skuff } from "./Skuff";
import { StedInfo } from "./StedInfo";
import { StedPunkter } from "./StedPunkter";
import { StartArk, type FerdigTur } from "./StartArk";
import { JobbValg, RuteValg, type Kartutsnitt } from "./StartSider";
import { Steder } from "./TurArk";
import { StoppMarkor } from "./StoppMarkor";
import { MykInn } from "./MykInn";
import { Portkode } from "./Portkode";
import { Ikon, type IkonNavn } from "./Ikon";
import { DekningMerke, GpsMerke, type GpsStatus } from "./NettBanner";
import { Profilbilde } from "./Profilbilde";
import { PosisjonVarsel } from "./PosisjonVarsel";
import { erExpoGo } from "../lib/gps";
import { lagreTurbilde, lesTuravvik, slettTurbilde, taVarePaBilde, type LagretAvvik } from "../lib/kjerne";
import { lukkMelding, meld } from "../lib/melding";
import { hvaErFeil, kanLeses } from "../lib/posisjonstilgang";
import { HAR_SATELLITT, useKartvalg, useVisMerker, type Kartlag } from "../lib/kartvalg";
import { meter, useKartPosisjon } from "../lib/kartposisjon";
import { erFramme, forlatt, harVaertPaa, kamera, klartUnna, peiling, stedetHer, tilSted, type Opphold } from "../lib/kjoring";
import { lagOmrader, omradeKamera } from "../lib/omrade";
import { synkNa } from "../lib/synk";
import { useKartglid, type Kartvisning } from "../lib/useKartglid";
import { useFerdigTid } from "../lib/useFerdigTid";
import { useKjorer } from "../lib/useKjorer";
import { useOmrade } from "../lib/useOmrade";
import { useVei } from "../lib/useVei";
import { klokke } from "../lib/klokke";
import { langs, punkterKamera, veiKamera } from "../lib/vei";
import { spor, vedEndring } from "../lib/lager";
import { stederMedJobb } from "../lib/jobb";
import { AKTIVITETER, avvikNavn, GRUNNER, type Aktivitet, type Rute, type Stopp } from "../lib/sesongdrift";
import { naermesteSted, omStedet, punkterRundt, punktType, VIS_KODE_M, type PunktType } from "../lib/stedsinfo";
import { paaFoto, useTheme } from "../lib/theme";
import { tilStopp, useTur } from "../lib/tur";
import { useMeg } from "../lib/useMeg";
import { omRuten, useStart } from "../lib/useStart";

// Kartverkets åpne WMTS-cache (gratis, krever kreditering «© Kartverket»).
/** Uten url er det kartet som følger med telefonen. */
type Lagkilde = { navn: string; url?: string; kreditt?: string; maksZoom: number; foto?: boolean };
const KARTLAG: Partial<Record<Kartlag, Lagkilde>> = {
  kart: { navn: "Kart", url: "https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png", kreditt: "© Kartverket", maksZoom: 18 },
  graatone: { navn: "Gråtone", url: "https://cache.kartverket.no/v1/wmts/1.0.0/topograatone/default/webmercator/{z}/{y}/{x}.png", kreditt: "© Kartverket", maksZoom: 18 },
};
// Apples flyfoto med veinavn følger med iPhone, uten nøkkel og kostnad.
if (HAR_SATELLITT) KARTLAG.satellitt = { navn: "Satellitt", maksZoom: 19, foto: true };
// Flyfoto vises bare når en kilde er satt opp (samme kilde som web, f.eks. Esri World Imagery med API-nøkkel).
const FLYFOTO_URL = process.env.EXPO_PUBLIC_FLYFOTO_URL;
if (FLYFOTO_URL) {
  KARTLAG.flyfoto = {
    navn: "Flyfoto",
    url: FLYFOTO_URL,
    kreditt: process.env.EXPO_PUBLIC_FLYFOTO_KREDITT ?? "Flyfoto",
    maksZoom: Number(process.env.EXPO_PUBLIC_FLYFOTO_MAKS_ZOOM ?? 19),
    foto: true,
  };
}
// Kartverkets kart er lyst og blender i en mørk bil. Apples eget kart er lyst eller mørkt som telefonen.
if (Platform.OS === "ios") KARTLAG.apple = { navn: "Apple Maps", maksZoom: 19 };
// Få valg: med satellitt trengs ikke gråtonene.
const kartlagListe = (["kart", HAR_SATELLITT ? "apple" : "graatone", "satellitt", "flyfoto"] as Kartlag[]).filter((k) => KARTLAG[k]);

/** Hele Norge med hav rundt. Dempes når Kartverkets lyse kart brukes i mørk modus. */
const DEMPET = [
  { latitude: 50, longitude: -15 },
  { latitude: 82, longitude: -15 },
  { latitude: 82, longitude: 50 },
  { latitude: 50, longitude: 50 },
];

/** Så mange steder får nummer på kartet. */
const NUMMER_MAKS = 20;

/** Plass til logo og kildehenvisning over arket, så bilen ikke havner bak dem. */
const FOT = 34;

/** Så nær ruten må bilen være for at begge skal vises før turen. Lenger unna ville ruten blitt for liten. */
const VIS_BILEN_M = 10_000;

const NORGE = { latitude: 63.43, longitude: 10.4, latitudeDelta: 8, longitudeDelta: 8 };

/** Så bredt tegnes sporet på området (m), før usikkerheten i GPS-en. */
const SPORBREDDE_M = 3;
/** Aktivitetene som skal dekke hele området. */
const DEKKER = ["broyting", "stroing", "hovling"];

function visAvstand(m: number) {
  return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace(".", ",")} km`;
}

const visMinutter = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} t ${min % 60} min`);

const tilKart = (p: { lat: number; lon: number }) => ({ latitude: p.lat, longitude: p.lon });

function visVarighet(fraIso: string, tilIso: string) {
  const min = Math.max(0, Math.round((Date.parse(tilIso) - Date.parse(fraIso)) / 60_000));
  return visMinutter(min);
}

function visTid(fraIso: string, na: number) {
  return visMinutter(Math.max(0, Math.floor((na - Date.parse(fraIso)) / 60_000)));
}

const INGEN_VEIER: Rute["roads"] = [];

export function Kartskjerm() {
  const { c, flis, radius, size, scheme } = useTheme();
  const inn = useSafeAreaInsets();
  const { klar, tur, ruter, steder, ventende, tilkoblet, modus, avslutt, angreStart, settStatus, aktivitet, velgAktivitet, nyttSted, merkPunkt, portkoder, valgtSted, velgSted: setValgtSted, hjelper } = useTur();
  const { ettKart, me } = useMeg();
  const valg = useStart();
  const { tilgang } = valg;
  /** Turen som nettopp ble avsluttet, med stedene slik de ble. */
  const [ferdigTur, setFerdigTur] = useState<(FerdigTur & { ruteId: string | null; stops: Stopp[] }) | null>(null);
  /** Siden som er åpen over kartet før turen. */
  const [startside, setStartside] = useState<"rute" | "jobb" | null>(null);
  /** Jobben som nettopp ble trykket. Stedene som ikke skal ha den, forsvinner fra kartet før turen starter. */
  const [valgtJobb, setValgtJobb] = useState<Aktivitet | null>(null);
  const kart = useRef<MapView>(null);
  const { pos: posisjon, retning } = useKartPosisjon({ utenTur: klar && !tur, lov: !!tilgang && kanLeses(tilgang) });
  const [sporet, setSporet] = useState<{ latitude: number; longitude: number }[]>([]);
  const [valgtLag, setLag] = useKartvalg();
  // Til sjåføren velger selv, følger kartet lys og mørk modus.
  const lag = valgtLag && KARTLAG[valgtLag] ? valgtLag : scheme === "dark" && KARTLAG.apple ? "apple" : "kart";
  const kilde = KARTLAG[lag] ?? KARTLAG.kart!;
  const foto = !!kilde.foto;
  /** Kartverkets kart er lyst, og blender i en mørk bil. */
  const demp = scheme === "dark" && !!kilde.url && !foto;
  const [visMerker, setVisMerker] = useVisMerker();
  const [visLag, setVisLag] = useState(false);
  const [folg, setFolg] = useState(true);
  /** Er arket dratt opp? */
  const [ark, setArk] = useState(false);
  const lukk = () => setArk(false);
  // Stedene som ikke var markert da sjåføren ville avslutte. Null når oversikten ikke vises.
  const [umarkerte, setUmarkerte] = useState<string[] | null>(null);
  // Hvor bilen sto da sjåføren trykket «Nytt sted», så punktet ikke flytter seg mens navnet skrives.
  const [nyttHer, setNyttHer] = useState<{ lat: number; lon: number } | null>(null);
  // Det samme når noe skal merkes: der bilen sto da knappen ble trykket.
  const [merkHer, setMerkHer] = useState<{ lat: number; lon: number; sted: { id: string; name: string }; svakGps: boolean } | null>(null);
  /** Kameraet er åpent, eller bildet er tatt og skal merkes. */
  const [fotograferer, setFotograferer] = useState(false);
  /** Avvikene som er lagret på denne turen. */
  const [avvik, setAvvik] = useState<LagretAvvik[]>([]);
  const [na, setNa] = useState(Date.now());
  const { height: skjermHoyde, width: skjermBredde } = useWindowDimensions();
  const [arkHoyde, setArkHoyde] = useState(0);
  /** Linjen med logo og kildehenvisning rett over arket. */
  const [fotHoyde, setFotHoyde] = useState(0);
  const [stripeHoyde, setStripeHoyde] = useState(0);
  /** «Kari vil hjelpe deg» ligger øverst til sjåføren har svart. */
  const [hjelpVises, setHjelpVises] = useState(false);
  // Mens arket dras, endrer høyden seg hele tiden. Kartet flytter seg når den har falt til ro.
  const arkVent = useRef<ReturnType<typeof setTimeout>>(undefined);
  function settArkHoyde(h: number) {
    clearTimeout(arkVent.current);
    arkVent.current = setTimeout(() => setArkHoyde(h), arkHoyde === 0 ? 0 : 120);
  }
  useEffect(() => () => clearTimeout(arkVent.current), []);
  // Feltet øverst vokser når dekningen er borte, så kartet må vite hvor høyt det er.
  const [kortHoyde, setKortHoyde] = useState(70);
  const kjorer = useKjorer(tur ? posisjon : null);
  // Sjåføren (eller passasjeren) kan åpne hele arket i fart. Det gjelder til bilen stopper.
  const [apnet, setApnet] = useState(false);
  // Steder bilen har kjørt fra uten at de er markert ferdig.
  const opphold = useRef<Opphold>(new Map());
  /** Steder bilen har stått på og kjørt fra på denne turen. */
  const vaertPaa = useRef(new Set<string>());
  /** Stedet sjåføren krysset av mens bilen var et annet sted. Lagres først når sjåføren har svart. */
  const [bekreft, setBekreft] = useState<{ sted: Stopp; at: number } | null>(null);
  const [forlatte, setForlatte] = useState<{ sted: Stopp; at: number }[]>([]);
  // Ruten kartet viser. Før turen er det den du har valgt, eller den et utkall gjelder.
  const utkallRute = valg.ubesvarteUtkall[0]?.route_id;
  const ruteId = tur ? tur.route_id : (utkallRute ?? (ferdigTur ? ferdigTur.ruteId : valg.rute?.id) ?? null);
  const kartRute = ruter.find((r) => r.id === ruteId);
  const ruteTegning = kartRute?.roads ?? INGEN_VEIER;

  const omrader = useMemo(() => {
    if (!tur) return [];
    const paTuren = tur.stops;
    const andre = ruteId ? [] : steder.filter((s) => !paTuren.some((t) => t.site_id === s.id)).map((s) => ({ ...s, site_id: s.id }));
    return lagOmrader([...paTuren, ...andre], steder, ruteTegning);
  }, [!!tur, tur?.stops, ruteId, steder, ruteTegning]);
  const { omrade, kjort, bommerM } = useOmrade(tur?.id, omrader, posisjon);
  const dekker = DEKKER.includes(aktivitet);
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
    if (!tur) return;
    void activateKeepAwakeAsync("tur");
    return () => void deactivateKeepAwake("tur");
  }, [!!tur]);

  // Skjermen står når turen starter og slutter, så alt som hørte til forrige tur, ryddes her.
  useEffect(() => {
    opphold.current = new Map();
    vaertPaa.current = new Set();
    setForlatte([]);
    setBekreft(null);
    setHoppet(null);
    setUmarkerte(null);
    setNyttHer(null);
    setMerkHer(null);
    setPaaVei(null);
    setSporet([]);
    setArk(false);
    setVisLag(false);
    setFolg(true);
    setFotograferer(false);
    setAvvik([]);
    if (!tur) return;
    setFerdigTur(null);
    let borte = false;
    void lesTuravvik(tur.id).then((a) => !borte && setAvvik(a));
    return () => void (borte = true);
  }, [tur?.id]);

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
    lukk();
    setVisLag(false);
    setUmarkerte(null);
  }, [kjorer]);

  // Før turen vises stedene på ruten. Uten rute vises alle, så kartet ikke er tomt.
  const stops = useMemo<Stopp[]>(() => {
    if (tur) return tur.stops;
    if (ferdigTur && !utkallRute) return ferdigTur.stops;
    const paaRuten = kartRute && (valgtJobb ? stederMedJobb(kartRute, steder, valgtJobb) : kartRute.site_ids.flatMap((id) => steder.find((s) => s.id === id) ?? []));
    return (paaRuten ?? steder).map(tilStopp);
  }, [tur, ferdigTur, utkallRute, kartRute, steder, valgtJobb]);
  const erGjort = (s: Stopp) => s.status === "ferdig" || s.status === "hoppet_over";
  const ferdige = stops.filter(erGjort).length;
  // Stedet knappen gjelder: det sjåføren har valgt, ellers det bilen står på, ellers neste i ruta.
  // Hjelperen tar ruta bakfra, så de to møtes på midten og ikke kjører til samme sted.
  const gjenstar = (tur ? stops : [])
    .filter((s) => !erGjort(s))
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
  const linjeKart = useMemo(() => linje?.map(tilKart) ?? [], [linje]);
  // Området bilen er på, tegnes for seg.
  const ruteveier = useMemo(() => (omrade ? ruteTegning.filter((v) => v.id !== omrade.veiId) : ruteTegning), [omrade?.veiId, ruteTegning]);
  // Langs veien når vi har den, ellers i luftlinje.
  const avstandNeste = vei?.m ?? (neste && posisjon ? tilSted(posisjon, neste) : null);
  /** «4 min». Under ett minutt sier avstanden nok. */
  const minutterNeste = !framme && vei?.sek != null && vei.sek >= 45 ? visMinutter(Math.round(vei.sek / 60)) : null;
  const ferdigTid = useFerdigTid(ark, gjenstar, steder, framme ? 0 : (vei?.sek ?? null));
  /** Bilen er inne på området til stedet arket viser. */
  const paaOmradet = !!omrade && !!neste && omrade.siteId === neste.site_id;
  const paaStedet = framme || paaOmradet;

  // Før sjåføren har kjørt i vei mot stedet, viser kartet hele veien dit. Etterpå følger det bilen.
  const [paaVei, setPaaVei] = useState<string | null>(null);
  useEffect(() => {
    if (kjorer && neste) setPaaVei(neste.site_id);
  }, [kjorer, neste?.site_id]);
  // Velger sjåføren et annet sted, vises veien dit selv om kartet var flyttet.
  useEffect(() => setFolg(true), [neste?.site_id]);
  const oversikt = !!linje && paaVei !== neste?.site_id;

  // Før turen står kartet i ro med nord opp og viser hele ruten, og bilen når den er i nærheten. Uten rute vises området rundt bilen.
  const rutepunkter = useMemo(
    () => (tur || (!kartRute && !ferdigTur) ? [] : [...stops.map((s) => ({ lat: s.lat, lon: s.lon })), ...tegningspunkter(ruteTegning).map((p) => ({ lat: p.latitude, lon: p.longitude }))]),
    [tur, kartRute, ferdigTur, stops, ruteTegning],
  );
  const harPosisjon = !!posisjon;
  /** Kameraet som viser punktene i ro, og bilen når den er i nærheten. */
  function kameraFor(punkter: { lat: number; lon: number }[]) {
    const skjerm = { hoyde: skjermHoyde, bredde: skjermBredde, topp: inn.top + 8 + kortHoyde, ark: arkHoyde + FOT };
    const naer = !!posisjon && punkter.some((p) => meter(posisjon, p) < VIS_BILEN_M);
    return punkterKamera(naer ? [...punkter, posisjon] : punkter, skjerm);
  }
  /** Der kartet kommer til å vise en rute når den velges, så bildet av den kan vokse dit. */
  function kartutsnitt(r: Rute): Kartutsnitt | null {
    const punkter = punkterFor(r, steder);
    if (punkter.length === 0) return null;
    const { center, mPerPunkt } = kameraFor(punkter);
    return { midt: { lat: center.latitude, lon: center.longitude }, y: skjermHoyde / 2, mPerPunkt };
  }
  useEffect(() => {
    // Arket kan dras opp uten at kartet hopper: ruten vises for det lave arket.
    if (tur || !folg || arkHoyde === 0 || ark) return;
    const punkter = rutepunkter.length > 0 ? rutepunkter : posisjon ? [posisjon] : stops;
    if (punkter.length === 0) return;
    const { mPerPunkt: _, ...mot } = kameraFor(punkter);
    kart.current?.animateCamera(mot, { duration: 600 });
  }, [!!tur, folg, ark, rutepunkter, harPosisjon, stops, arkHoyde, kortHoyde, skjermHoyde, skjermBredde]);

  // Som i Apple Maps: kartet følger bilen og snur seg etter kjøreretningen. På et område står det i ro med nord opp,
  // og før sjåføren har kjørt i vei, viser det hele veien.
  const sisteRetning = useRef(0);
  if (retning != null) sisteRetning.current = retning;
  const fart = kjorer ? (posisjon?.fart ?? 0) : 0;
  const bil = useMemo(() => posisjon && { lat: posisjon.lat, lon: posisjon.lon, retning, fart }, [posisjon, retning, fart]);
  const skjerm = { hoyde: skjermHoyde, bredde: skjermBredde, topp: inn.top + 8 + kortHoyde, ark: arkHoyde + FOT };
  const visning = ((): Kartvisning | null => {
    if (!tur || !folg || !posisjon) return null;
    const plass = Object.values(skjerm).join();
    if (omrade) return { nokkel: `omrade ${omrade.id} ${plass}`, kamera: (b) => omradeKamera(omrade.flater, b, skjerm) };
    if (oversikt && linje) {
      const k = veiKamera(linje, skjerm);
      // Står i ro til bilen har flyttet seg omtrent 100 meter, i stedet for å justere seg for hvert punkt.
      const fra = `${posisjon.lat.toFixed(3)} ${posisjon.lon.toFixed(3)}`;
      return { nokkel: `vei ${neste?.site_id} ${!!vei} ${fra} ${plass}`, kamera: () => k };
    }
    return { nokkel: `bil ${retning != null} ${plass}`, kamera: (b) => kamera(b, b.retning ?? 0, b.fart, skjerm) };
  })();
  const glid = useKartglid(kart, bil, visning);
  useEffect(() => {
    // Bredden på sporet i området følger hvor nært kartet står.
    if (omrade && posisjon && visning) setMPerPunkt(omradeKamera(omrade.flater, posisjon, skjerm).mPerPunkt);
  }, [visning?.nokkel]);

  // Et lite dunk når bilen er framme, så sjåføren slipper å følge med på skjermen.
  useEffect(() => {
    if (framme) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  }, [framme, neste?.site_id]);

  // Har bilen vært på et sted og kjørt videre, spør vi om det er ferdig, så det ikke glemmes.
  // Appen krysser aldri av selv: GPS-en foreslår, og sjåføren bestemmer.
  useEffect(() => {
    if (!posisjon || posisjon.noyaktighet > 50) return;
    const nye = forlatt(opphold.current, posisjon, gjenstar);
    nye.forEach((n) => vaertPaa.current.add(n.sted.site_id));
    if (nye.length > 0) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    setForlatte((f) => {
      const igjen = f.filter((x) => x.sted.site_id !== her?.site_id && !nye.some((n) => n.sted.site_id === x.sted.site_id));
      return nye.length === 0 && igjen.length === f.length ? f : [...igjen, ...nye];
    });
  }, [posisjon]);
  const sporOm = forlatte.find((f) => gjenstar.some((s) => s.site_id === f.sted.site_id));
  // Spørsmålet faller bort når bilen kommer fram, eller når en kollega har tatt stedet.
  const bekreftNa = bekreft && her?.site_id !== bekreft.sted.site_id && gjenstar.some((s) => s.site_id === bekreft.sted.site_id) ? bekreft : null;
  useEffect(() => {
    if (bekreft && !bekreftNa) setBekreft(null);
  }, [bekreft, bekreftNa]);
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
  // Det sjåføren må vite om stedet, vises der jobben gjøres. Litt før også, for porten kan stå et stykke unna.
  const nesteSted = neste ? steder.find((s) => s.id === neste.site_id) : undefined;
  const naer = !!neste && !!posisjon && tilSted(posisjon, neste) <= VIS_KODE_M;
  const portkode = neste && (naer || ark) ? portkoder[neste.site_id] : undefined;
  const punkter = posisjon && visMerker ? punkterRundt(posisjon, steder, kjorer) : [];
  // Punkter fra vegdatabanken skal krediteres der de vises (NLOD).
  const kreditt = [kilde.kreditt, punkter.some((p) => p.nvdb_id) && "NVDB, Statens vegvesen (NLOD)"].filter(Boolean).join(" · ");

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
  /**
   * Et feiltrykk i listen kan gi kunden feil beskjed, så appen spør når GPS-en er god og bilen er klart et annet
   * sted. Har bilen vært på stedet, eller er GPS-en usikker, lagres det rett.
   */
  function kryssAv(s: Stopp) {
    const sikker = gps === "god" && !!posisjon;
    const tegnet = steder.find((x) => x.id === s.site_id);
    const medFlater = { ...s, flater: omrader.find((o) => o.siteId === s.site_id)?.flater };
    if (!sikker || vaertPaa.current.has(s.site_id) || harVaertPaa(opphold.current, s) || !klartUnna(posisjon, medFlater, tegnet)) return ferdigMedSted(s);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    lukk();
    setHoppet(null);
    setBekreft({ sted: s, at: Date.now() });
  }
  function hoppOver(s: Stopp) {
    const at = Date.now();
    void settStatus(s.site_id, "hoppet_over", at);
    if (valgtSted === s.site_id) setValgtSted(null);
    lukk();
    // I fart spør vi ikke om noe.
    if (!kjorer) return setHoppet({ sted: s, at });
    meld({ tekst: `Hoppet over: ${s.name}`, tone: tilkoblet ? "ok" : "venter", plass: "topp", valg: { tekst: "Angre", gjor: () => void settStatus(s.site_id, null) } });
  }
  const igjen = stops.length - ferdige;

  /** Er noen steder ikke markert, vises de først, så ingen blir glemt. Hjelperen svarer bare for steder bilen var på. */
  function villAvslutte() {
    const uten = gjenstar.filter((s) => !hjelper || s.status === "besokt");
    if (uten.length === 0) return void avsluttTuren();
    lukk();
    // «Ferdig: …» fra siste sted skal ikke ligge oppå listen.
    lukkMelding();
    setUmarkerte(uten.map((s) => s.site_id));
  }

  /** Kort oppsummering etter turen, så sjåføren ser at den er lagret. */
  async function avsluttTuren() {
    if (!tur) return;
    const oppsummert = (slutt: string) =>
      [visVarighet(tur.started_at, slutt), stops.length > 0 ? `${ferdige} av ${stops.length} steder` : "", tilkoblet ? "" : "sendes når du har dekning"].filter(Boolean).join(" · ");
    // På ett kart blir oppsummeringen stående i arket til sjåføren er ferdig med den.
    const vis = (slutt: string) =>
      setFerdigTur({
        navn: tur.route_name ?? "Tur uten rute",
        tall: [
          { verdi: visVarighet(tur.started_at, slutt), navn: "Varighet" },
          ...(stops.length > 0 ? [{ verdi: `${ferdige} av ${stops.length}`, navn: "Steder" }] : []),
          { verdi: klokke(slutt), navn: "Ferdig" },
        ],
        usendt: !tilkoblet,
        ruteId: tur.route_id ?? null,
        stops,
      });
    if (ettKart) vis(new Date().toISOString());
    // En glemt tur kan ha vært ferdig før nå. Da er det den tiden som gjelder.
    const slutt = (await avslutt()) ?? new Date().toISOString();
    if (ettKart) vis(slutt);
    // «Angre» i en beskjed som står igjen, gjelder ikke når turen er slutt.
    if (ettKart) return lukkMelding();
    meld({
      tekst: "Turen er avsluttet",
      undertekst: oppsummert(slutt),
      tone: tilkoblet ? "ok" : "venter",
      plass: "topp",
    });
  }

  const overArket = arkHoyde + 6 + (fotHoyde > 0 ? fotHoyde + 8 : 0);
  /** Et kort øverst som sjåføren må svare på. Da er det bare det som gjelder. */
  const opptattKort = !!nyttHer || !!merkHer;
  // På små telefoner når arket opp til det som ligger øverst når det er dratt opp. Da viker det for arket.
  const ledig = ark ? skjermHoyde - arkHoyde - fotHoyde - inn.top - 24 : Infinity;
  function visHjelp(vises: boolean) {
    setHjelpVises(vises);
    // Spørsmålet er omtrent 200 høyt. Får det ikke plass over arket, legges arket ned.
    if (vises && ledig < 200) setArk(false);
  }

  /** Hva arket viser. Skifter det, glir arket til den nye høyden. */
  const arkNokkel = !tur
    ? (valg.ubesvarteUtkall[0]?.id ?? (ferdigTur ? "ferdig" : "start"))
    : bekreftNa ? "bekreft" : sporOm && !hoppet ? "sporsmal" : hoppet ? "hoppet" : enkel ? "fart" : `sted-${neste?.site_id}-${paaStedet}`;

  /** Starter turen med ett trykk. Et feiltrykk angres i beskjeden, og da har turen aldri vært der. */
  async function startMed(jobb: Aktivitet) {
    if (valgtJobb || valg.starter) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    setValgtJobb(jobb);
    void velgAktivitet(jobb);
    const med = kartRute ? stederMedJobb(kartRute, steder, jobb).length : 0;
    // Faller noen steder bort, får sjåføren se det på kartet først.
    if (kartRute && med < stops.length) await new Promise((ok) => setTimeout(ok, 450));
    const startet = await valg.startTur({ jobb, kanAngres: true });
    setValgtJobb(null);
    if (!startet) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    meld({
      tekst: `${AKTIVITETER.find((a) => a.verdi === jobb)?.navn} er startet`,
      undertekst: kartRute ? (med === 1 ? "1 sted" : `${med} steder`) : undefined,
      plass: "topp",
      valg: { tekst: "Angre", gjor: () => void angre() },
    });
  }
  async function angre() {
    if (await angreStart()) return;
    meld({ tekst: "Turen er alt sendt", undertekst: "Dra opp arket og velg «Avslutt turen»", tone: "venter", plass: "topp" });
  }

  /** Før turen ligger bare knappene oppå kartet, uten ark. */
  const bareKnapp = arkNokkel === "start";

  const flate = { backgroundColor: c.surface, borderColor: c.line, borderWidth: StyleSheet.hairlineWidth };
  const graa = { backgroundColor: c.raised, borderRadius: radius.control, minHeight: size.glove };
  const ikonknapp = (navn: IkonNavn, etikett: string, onPress: () => void, aktiv = false) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={etikett}
      onPress={onPress}
      hitSlop={{ left: 14, right: 12 }}
      style={({ pressed }) => [styles.ikonknapp, { width: size.touchTarget, height: size.touchTarget }, (aktiv || pressed) && { backgroundColor: c.raised }]}
    >
      <Ikon navn={navn} farge={aktiv ? c.link : c.text} />
    </Pressable>
  );

  function nyttStedHer() {
    if (!posisjon) return meld({ tekst: "Venter på GPS-signal", undertekst: "Prøv igjen om litt", tone: "venter", plass: "topp" });
    lukk();
    setNyttHer({ lat: posisjon.lat, lon: posisjon.lon });
  }

  // Et sted som nettopp er lagret på turen, er ikke i stedslisten før det er sendt.
  const merkSted = !posisjon
    ? undefined
    : (framme || paaOmradet) && neste
      ? { id: neste.site_id, name: neste.name }
      : naermesteSted(posisjon, [...steder, ...stops.map((s) => ({ id: s.site_id, name: s.name, lat: s.lat, lon: s.lon }))]);
  /** Plussknappen: merk noe på stedet, eller lagre et nytt sted når det ikke er noe i nærheten. */
  function merkNoeHer() {
    if (!posisjon) return meld({ tekst: "Venter på GPS-signal", undertekst: "Prøv igjen om litt", tone: "venter", plass: "topp" });
    const paa = merkSted;
    if (!paa) return nyttStedHer();
    lukk();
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

  /** Lukker kameraet og sier hva som ble lagret. Nålen avgjør stedet, så bildet ikke havner hos feil kunde. */
  async function lagreAvvik(a: NyttAvvik) {
    if (!tur) return;
    const ider: string[] = [];
    const angre = async () => {
      for (const id of ider) await slettTurbilde(id);
      setAvvik(await lesTuravvik(tur.id));
    };
    try {
      for (const b of a.bilder) {
        const fil = await taVarePaBilde(b.uri);
        ider.push(await lagreTurbilde(tur.id, { site_id: a.sted?.site_id ?? null, at: b.at, kind: a.kind, punkt: a.punkt }, fil));
      }
    } catch (e) {
      // Sjåføren prøver igjen med alle bildene, så de som rakk å bli lagret, må bort. Ellers kommer de to ganger.
      await angre();
      throw e;
    }
    setAvvik(await lesTuravvik(tur.id));
    setFotograferer(false);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    void synkNa();
    meld({
      tekst: `${avvikNavn(a.kind)} lagret`,
      undertekst: [a.bilder.length > 1 && `${a.bilder.length} bilder`, a.sted?.name, !tilkoblet && "Sendes når du har dekning"].filter(Boolean).join(" · ") || undefined,
      tone: tilkoblet ? "ok" : "venter",
      plass: "topp",
      valg: { tekst: "Angre", gjor: () => void angre().then(() => synkNa()) },
    });
  }
  /**
   * Bildet hører til stedet bilen står på, også når det nettopp er markert ferdig. Er bilen ikke framme noe sted,
   * er det tatt underveis: å gjette på neste sted kunne sendt bildet til feil kunde.
   */
  const avvikSteder = fotograferer ? stops.map((s) => ({ ...s, flater: omrader.find((o) => o.siteId === s.site_id)?.flater })) : [];
  const avvikStedet = !fotograferer ? undefined : framme && neste ? avvikSteder.find((s) => s.site_id === neste.site_id) : posisjon && posisjon.noyaktighet <= 50 ? stedetHer(posisjon, avvikSteder) : undefined;

  // «Ferdig» trengs bare der jobben gjøres, eller når GPS-en ikke kan si hvor bilen er. Ellers krysses det av i listen.
  const visFerdig = !!neste && (paaStedet || gps !== "god");

  const om = omStedet(nesteSted);
  // Er det bare noen å ringe, vises det først når arket er åpent.
  const visInfo = (!!(om.sno || om.passPaa || nesteSted?.note) && (naer || paaStedet || ark)) || (!!nesteSted?.contact && ark);
  const visFast = !neste || (visFerdig && !ark) || visInfo;

  /** Velger neste sted, fra listen eller kartet. Veien dit vises med en gang. */
  function kjorTil(s: Stopp) {
    lukk();
    if (s.site_id === neste?.site_id || erGjort(s)) return;
    const forrige = valgtSted;
    void Haptics.selectionAsync().catch(() => {});
    setValgtSted(s.site_id);
    meld({ tekst: `Neste: ${s.name}`, plass: "topp", valg: { tekst: "Angre", gjor: () => setValgtSted(forrige) } });
  }

  // Markørene tegnes ikke på nytt for hver GPS-posisjon, så de får en fast funksjon som leser det siste.
  const trykketSted = useRef<(s: Stopp) => void>(() => {});
  trykketSted.current = (s) => (tur ? kjorTil(s) : router.push({ pathname: "/sted/[id]", params: { id: s.site_id } }));
  const trykkSted = useCallback((s: Stopp) => trykketSted.current(s), []);
  /** Rekkefølgen på ruten, før turen. Har ruten mange steder, blir tallene bare rot. */
  const visNummer = !tur && !!kartRute && !(ferdigTur && !utkallRute) && stops.length <= NUMMER_MAKS;

  // Under Kartverkets kart ligger Apples flyfoto uten navn. Med «standard» tegner iPhone sine egne veinavn oppå.
  const mapType = Platform.OS === "android" ? "none" : lag === "satellitt" ? "hybrid" : kilde.url ? "satellite" : "standard";
  const fliser = kilde.url && (
    <UrlTile key={lag} urlTemplate={kilde.url} maximumZ={19} maximumNativeZ={kilde.maksZoom} shouldReplaceMapContent tileCacheMaxAge={7 * 24 * 3600} zIndex={-1} />
  );
  const demping = <Polygon coordinates={DEMPET} fillColor={demp ? c.bg + "73" : "transparent"} strokeColor="transparent" strokeWidth={0} zIndex={-1} />;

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
        mapType={mapType}
        // Apples logo og «Juridisk» skal synes, så de flyttes opp over arket.
        appleLogoInsets={kilde.url ? undefined : { left: 12, bottom: overArket, top: 0, right: 0 }}
        legalLabelInsets={kilde.url ? undefined : { right: 12, bottom: overArket, top: 0, left: 0 }}
        userInterfaceStyle={scheme}
        rotateEnabled={!omrade}
        pitchEnabled={false}
        showsCompass={false}
        showsPointsOfInterests={false}
        toolbarEnabled={false}
        onPanDrag={() => setFolg(false)}
        // Kartet slipper taket mens fingrene legges på, så det ikke drar imot. To fingre er zoom.
        onTouchStart={(e) => (e.nativeEvent.touches.length > 1 ? setFolg(false) : glid.pause())}
        // Mens kartet følger bilen, kommer dette for hvert bilde, så her gjelder det bare når sjåføren har flyttet det.
        onRegionChangeComplete={(r) => {
          if (visning) return;
          void glid.kartetFlyttet();
          if (omrade) setMPerPunkt((r.latitudeDelta * 111_320) / skjermHoyde);
        }}
        onRegionChangeStart={(_r, d) => d?.isGesture && setFolg(false)}
      >
        {fliser}
        {/* iPhone legger en flate som endres, øverst. Skifter kartet eller streken, legges derfor alt på nytt i riktig rekkefølge. */}
        <Fragment key={`${lag}-${scheme}-${!!linje}-${omrade?.id ?? ""}`}>
          {/* Kartverket har ikke et mørkt kart. Står alltid her, også gjennomsiktig: iPhone legger det som kommer sist, øverst, og da ville rutene blitt dempet. */}
          {demping}
          <RuteTegning foto={foto} dempet={!!linje} veier={ruteveier} />
          {omrade && <OmradeTegning foto={foto} omrade={omrade} kjort={dekker ? kjort : []} bredde={SPORBREDDE_M / mPerPunkt} usikkert={bommerM / mPerPunkt} />}
          {!omrade && sporet.length > 1 && <Polyline coordinates={sporet} strokeColor={foto ? paaFoto.ok + "B3" : c.ok + "66"} strokeWidth={5} lineCap="round" lineJoin="round" />}
          {/* Veien til neste sted er det tydeligste på kartet. */}
          {linje && !omrade && (
            <>
              {(vei || foto) && <Polyline coordinates={linjeKart} strokeColor={foto ? paaFoto.kant : flis.bla} strokeWidth={vei ? (foto ? 12 : 10) : 8} lineCap="round" lineJoin="round" zIndex={3} />}
              <Polyline coordinates={linjeKart} strokeColor={c.action} strokeWidth={vei ? 8 : 5} lineDashPattern={vei ? undefined : [10, 10]} lineCap="round" lineJoin="round" zIndex={4} />
            </>
          )}
        </Fragment>
        {neste && linje && !omrade && (
          <Marker key={`neste-${neste.site_id}-${scheme}`} coordinate={{ latitude: neste.lat, longitude: neste.lon }} anchor={{ x: 0.5, y: 1 }} centerOffset={{ x: 0, y: -33 }} tracksViewChanges={false} zIndex={8}>
            <View style={styles.skilt}>
              <Text style={[styles.skiltTekst, { color: c.text, backgroundColor: c.surface, borderColor: c.line }]} numberOfLines={1}>{neste.name}</Text>
              <View style={[styles.skiltPinne, { backgroundColor: c.surface }]} />
              <View style={[styles.skiltFot, { backgroundColor: c.action, borderColor: paaFoto.kant }]} />
            </View>
          </Marker>
        )}
        {stops.filter((s) => s.site_id !== neste?.site_id || !linje || !!omrade).map((s) => (
          <StoppMarkor
            key={`${s.site_id}-${s.status}-${foto}-${scheme}-${visNummer ? stops.indexOf(s) : ""}`}
            stopp={s}
            nummer={visNummer ? stops.indexOf(s) + 1 : undefined}
            foto={foto}
            onTrykk={trykkSted}
          />
        ))}
        <StedPunkter punkter={punkter} />
        <AvvikMerker avvik={avvik} />
        {posisjon && <BilMarkor glid={glid} />}
      </MapView>

      {/* Øverst: tid og hvor mange steder som er ferdige. Til høyre: kartlag og følg bilen. */}
      {!opptattKort && !hjelpVises && <View style={[styles.topp, { top: inn.top + 8 }]} pointerEvents="box-none">
        {kortHoyde <= ledig && <View pointerEvents="box-none" onLayout={(e) => setKortHoyde(e.nativeEvent.layout.height)} style={[styles.venstre, bareKnapp && { flex: 1 }]}>
        {bareKnapp && ruter.length > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${valg.rute?.name ?? "Uten rute"}. Bytt rute`}
            onPress={() => setStartside("rute")}
            style={({ pressed }) => [styles.rute, flate, { borderRadius: radius.card, minHeight: size.glove }, pressed && { backgroundColor: c.raised }]}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.rutenavn, { color: c.text }]} numberOfLines={2}>{valg.rute?.name ?? "Uten rute"}</Text>
              <Text style={{ color: c.muted, fontSize: 15 }} numberOfLines={2}>
                {valg.rute && valg.dineRuter.includes(valg.rute) && <Text style={{ color: c.ok, fontWeight: "600" }}>Din rute · </Text>}
                {valg.rute ? omRuten(valg.rute) : "Trykk for å velge en rute"}
              </Text>
            </View>
            <Ikon navn="neste" farge={c.muted} str={18} />
          </Pressable>
        )}
        <View style={[styles.statuskort, flate, { borderRadius: radius.card }, !tilkoblet && { backgroundColor: c.warnBg, borderColor: c.warn }]}>
          {tur && <View style={styles.tidRad}>
            <Text style={[styles.tid, { color: c.text }]}>{visTid(tur.started_at, na)}</Text>
            <Text style={{ color: c.muted, fontSize: 16 }}>
              {[AKTIVITETER.find((a) => a.verdi === aktivitet)?.navn, stops.length > 0 && `${ferdige} av ${stops.length}`].filter(Boolean).join(" · ")}
            </Text>
          </View>}
          {tur && stops.length > 0 && (
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.framdrift, { backgroundColor: c.line }]}>
              <View style={[styles.framdriftFyll, { backgroundColor: c.ok, width: `${(ferdige / stops.length) * 100}%` }]} />
            </View>
          )}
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
        </View>}
        {/* Én samlet stripe, som i Apple Kart. */}
        {(!enkel || !folg) && stripeHoyde <= ledig && <View onLayout={(e) => setStripeHoyde(e.nativeEvent.layout.height)} style={[styles.stripe, flate, { borderRadius: radius.card }]}>
          {/* Et utkall er høyt, og på små telefoner trenger det plassen. */}
          {!tur && !valg.ubesvarteUtkall[0] && (
            <Pressable accessibilityRole="button" accessibilityLabel="Meg" onPress={() => router.navigate("/meg")} style={[styles.ikonknapp, { width: size.touchTarget, height: size.touchTarget }]}>
              <Profilbilde brukerId={me?.user.id} navn={me?.user.name} str={32} />
            </Pressable>
          )}
          {!tur && ikonknapp("sok", "Finn et sted", () => router.push("/steder"))}
          {!tur && (
            <View>
              {ikonknapp("bjelle", valg.uleste > 0 ? `Varsler, ${valg.uleste} nye` : "Varsler", () => router.push("/varsler"))}
              {valg.uleste > 0 && <View pointerEvents="none" style={[styles.ulest, { backgroundColor: c.crit, borderColor: c.surface }]} />}
            </View>
          )}
          {!enkel && ikonknapp("lag", "Velg kartlag", () => setVisLag((v) => !v), visLag)}
          {tur && !enkel && ikonknapp("kamera", "Ta bilde av avvik", () => { lukk(); setVisLag(false); setFotograferer(true); })}
          {tur && !enkel && ikonknapp("pluss", "Merk noe her, eller lagre et nytt sted", merkNoeHer)}
          {/* Bare når kartet er flyttet, som i Apple Kart. */}
          {!folg && ikonknapp("folg", tur ? "Følg bilen" : "Vis hele ruten", () => setFolg(true))}
        </View>}
      </View>}

      {visLag && !opptattKort && !hjelpVises && (
        <MykInn style={[styles.lagmeny, flate, { top: inn.top + 8 + kortHoyde + 8, right: 12 + size.touchTarget + 10, borderRadius: radius.card }]}>
          <Text style={[styles.overskrift, { color: c.muted, paddingHorizontal: 10, paddingTop: 6 }]}>Velg kart</Text>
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
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.text, fontSize: 16, fontWeight: lag === k ? "600" : "400" }}>{KARTLAG[k]?.navn}</Text>
                {KARTLAG[k]?.foto && !tilkoblet && <Text style={{ color: c.muted, fontSize: 13 }}>Kan mangle uten dekning</Text>}
              </View>
              {lag === k && <Ikon navn="hake" farge={c.link} str={18} />}
            </Pressable>
          ))}
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: visMerker }}
            accessibilityLabel="Vis merker i kartet"
            onPress={() => setVisMerker(!visMerker)}
            style={[styles.lagvalg, styles.merkevalg, { minHeight: size.glove, borderTopColor: c.line }]}
          >
            <Text style={{ color: c.text, fontSize: 16 }}>Vis merker</Text>
            <Switch value={visMerker} onValueChange={setVisMerker} trackColor={{ true: c.action, false: c.line }} />
          </Pressable>
        </MykInn>
      )}

      {merkHer && <MerkPunkt stedNavn={merkHer.sted.name} svakGps={merkHer.svakGps} onVelg={(k) => void merk(k)}
          onNyttSted={() => {
            setNyttHer({ lat: merkHer.lat, lon: merkHer.lon });
            setMerkHer(null);
          }}
          onAvbryt={() => setMerkHer(null)} />}

      {tur && nyttHer && (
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
      {!opptattKort && <MyktArk nokkel={arkNokkel} style={styles.bunn}>
        {/* Ligger over arket i samme kolonne, så den følger med når arket dras og aldri havner oppå det. */}
        <View pointerEvents="none" onLayout={(e) => setFotHoyde(e.nativeEvent.layout.height)} style={styles.kartfot}>
          {/* I fart er det bare veien som teller. Apples kart har sin egen logo her. */}
          {!!kilde.url && !enkel && (
            <View style={[styles.logo, { backgroundColor: c.surface }]}>
              <Logo hoyde={20} />
            </View>
          )}
          {!!kreditt && <Text style={[styles.kreditering, { color: c.text, backgroundColor: c.surface }]}>{kreditt}</Text>}
          {omrade && dekker && (
            <Text style={[styles.omtrentlig, { color: c.text, backgroundColor: c.surface }]}>Omtrentlig · GPS ± {bommerM} m</Text>
          )}
        </View>
        <View onLayout={(e) => settArkHoyde(e.nativeEvent.layout.height)} style={[bareKnapp ? styles.bareKnapp : [styles.ark, { backgroundColor: c.surface, borderColor: c.line, borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet }], { paddingBottom: Math.max(inn.bottom, 12) + 8 }]}>
        {!tur ? (
          <StartArk valg={valg} ferdig={ferdigTur} onSettFerdig={() => setFerdigTur(null)} onStart={(j) => void startMed(j)} onAnnenJobb={() => setStartside("jobb")} />
        ) : bekreftNa ? (
          <View style={styles.sporsmal}>
            <Text style={[styles.overskrift, { color: c.muted }]}>Du er ikke ved</Text>
            <Text style={[styles.stedNavn, { color: c.text }]} numberOfLines={2}>{bekreftNa.sted.name}</Text>
            <Text style={{ color: c.text, fontSize: 17, marginBottom: 6 }}>Ferdig likevel?</Text>
            {/* Et feiltrykk er det vanligste her, så det er den fylte knappen. */}
            <Knapp tekst="Nei, ikke ferdig" onPress={() => setBekreft(null)} />
            <Knapp
              variant="sekundar"
              tekst="Ja, ferdig"
              onPress={() => {
                setBekreft(null);
                ferdigMedSted(bekreftNa.sted, bekreftNa.at);
              }}
            />
          </View>
        ) : sporOm && !hoppet ? (
          <View style={styles.sporsmal}>
            <Text style={[styles.overskrift, { color: c.muted }]}>Du har kjørt videre</Text>
            <Text style={[styles.stedNavn, { color: c.text, marginBottom: 6 }]} numberOfLines={2}>Ferdig med {sporOm.sted.name}?</Text>
            <Knapp
              tekst="Ja, ferdig"
              onPress={() => {
                glemSporsmal(sporOm.sted.site_id);
                ferdigMedSted(sporOm.sted, sporOm.at);
              }}
            />
            <Knapp variant="sekundar" tekst="Nei, jeg skal tilbake" onPress={() => glemSporsmal(sporOm.sted.site_id)} />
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
              <Text style={[styles.avstand, { color: c.text }]}>
                {avstandNeste != null ? visAvstand(avstandNeste) : "Neste"}
                {minutterNeste && <Text style={[styles.minutter, { color: c.muted }]}>  {minutterNeste}</Text>}
              </Text>
              <Text style={{ color: c.text, fontSize: 20, fontWeight: "500" }} numberOfLines={1}>{neste.name}</Text>
              {/* Porten kommer før stedet, så koden må synes mens bilen ruller fram. */}
              {!!portkode && <Portkode kode={portkode} />}
            </View>
          </Pressable>
        ) : (
          <Skuff
            apen={ark}
            onApen={setArk}
            topp={
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: ark }}
                accessibilityHint="Viser stedene på turen, søk og «Avslutt turen»"
                style={styles.nesteRad}
                onPress={() => setArk(!ark)}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.overskrift, { color: c.link }]} numberOfLines={1}>
                    {hjelper ? `Hjelper ${hjelper.navn} · ` : ""}
                    {!neste
                      ? stops.length > 0 ? tur.route_name ?? "Turen" : "Tur uten rute"
                      : framme ? "Du er framme" : `Neste${avstandNeste != null ? ` · ${visAvstand(avstandNeste)}` : ""}${minutterNeste ? ` · ${minutterNeste}` : ""}`}
                  </Text>
                  <Text style={[styles.stedNavn, { color: c.text }]} numberOfLines={paaStedet ? 2 : 1}>{neste?.name ?? (stops.length > 0 ? "Alle steder er ferdige" : "Turen registreres")}</Text>
                  {!!portkode && <Portkode kode={portkode} />}
                </View>
                <View style={[styles.pilKnapp, { backgroundColor: c.raised }]}>
                  <Ikon navn={ark ? "ned" : "opp"} farge={c.muted} str={18} />
                </View>
              </Pressable>
            }
            fast={
              <View style={{ gap: 12, paddingTop: visFast ? 12 : 0 }}>
                {visInfo && <StedInfo key={neste?.site_id} sted={nesteSted} alt={ark} />}
                {visFerdig && neste && !ark && (
                  <Knapp tekst="Ferdig" etikett="Ferdig med stedet" onPress={() => ferdigMedSted(neste)} />
                )}
                {!neste && <HoldKnapp variant="hoved" ikon="stopp" tekst="Avslutt turen" holdTekst="Hold inne for å avslutte" onFerdig={villAvslutte} />}
              </View>
            }
          >
            <View style={{ paddingTop: 14, gap: 12 }}>
              {/* Neste sted står øverst i arket, så det er ikke med i listen under. */}
              {neste && (
                <View style={styles.knapperad}>
                  <View style={{ flex: 1 }}>
                    <Knapp variant="sekundar" ikon="hake" tekst="Ferdig" etikett={`Ferdig med ${neste.name}`} onPress={() => kryssAv(neste)} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Knapp variant="sekundar" ikon="hopp" tekst="Hopp over" etikett={`Hopp over ${neste.name}`} onPress={() => hoppOver(neste)} />
                  </View>
                </View>
              )}
              {ferdigTid && (
                <Text style={{ color: c.muted, fontSize: 16 }}>
                  {igjen === 1 ? "1 sted" : `${igjen} steder`} igjen · ferdig ca. {klokke(ferdigTid)}
                </Text>
              )}
              <Steder
                // Det som gjenstår står øverst.
                stops={[...stops.filter((s) => !erGjort(s) && s.site_id !== neste?.site_id), ...stops.filter(erGjort)]}
                portkoder={portkoder}
                // Resten av arket er omtrent 400 høyt, og litt av kartet skal synes mellom det og statusen øverst.
                maksHoyde={Math.max(120, Math.min(skjermHoyde * 0.28, skjermHoyde - inn.top - kortHoyde - fotHoyde - 530))}
                onVelg={kjorTil}
                onFerdig={kryssAv}
                onHoppOver={hoppOver}
                onAngre={(s) => void settStatus(s.site_id, null)}
                onSok={() => {
                  lukk();
                  router.push("/steder");
                }}
              />
              {neste && (
                <HoldKnapp
                  ikon="stopp"
                  tekst="Avslutt turen"
                  holdTekst={igjen > 0 ? `Hold inne · ${igjen} ${igjen === 1 ? "sted" : "steder"} er ikke ferdig` : "Hold inne"}
                  onFerdig={villAvslutte}
                />
              )}
            </View>
          </Skuff>
        )}
        {/* Fyller under arket mens det glir ned til en lavere høyde. */}
        {!bareKnapp && <View pointerEvents="none" style={[styles.under, { backgroundColor: c.surface }]} />}
        </View>
      </MyktArk>}

      {/* Etter arket, så kortet ligger øverst også når arket er dratt opp på en liten telefon. */}
      {tur && !opptattKort && <HjelpSporsmal topp={inn.top + 8} onVises={visHjelp} />}

      {umarkerte && (
        <AvsluttOversikt
          steder={stops.filter((s) => umarkerte.includes(s.site_id))}
          onMarker={(s, status) => settStatus(s.site_id, status, status === "ferdig" && s.left_at ? Date.parse(s.left_at) : undefined)}
          onFortsett={() => setUmarkerte(null)}
          onAvslutt={() => void avsluttTuren()}
        />
      )}

      {!tur && startside === "rute" && <RuteValg valg={valg} kartutsnitt={kartutsnitt} onLukk={() => setStartside(null)} />}
      {startside === "jobb" && <JobbValg onVelg={(j) => void startMed(j)} onLukk={() => setStartside(null)} />}

      {tur && fotograferer && (
        <AvvikBilde
          pos={posisjon}
          stedet={avvikStedet ?? null}
          steder={avvikSteder}
          reserve={neste ?? stops[0] ?? null}
          kart={{ mapType, userInterfaceStyle: scheme }}
          kartlag={<>{fliser}{demping}</>}
          kreditt={kilde.kreditt}
          onLagre={lagreAvvik}
          onLukk={() => setFotograferer(false)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  topp: { position: "absolute", left: 12, right: 12, flexDirection: "row", alignItems: "flex-start", gap: 10 },
  stripe: { borderCurve: "continuous", marginLeft: "auto", overflow: "hidden" },
  venstre: { flexShrink: 1, alignItems: "flex-start", gap: 8 },
  rute: { borderCurve: "continuous", alignSelf: "stretch", flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, paddingLeft: 18, paddingRight: 14 },
  rutenavn: { fontSize: 20, fontWeight: "700", letterSpacing: -0.5 },
  statuskort: { borderCurve: "continuous", paddingVertical: 10, paddingHorizontal: 14, gap: 2, flexShrink: 1 },
  tidRad: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8 },
  framdrift: { height: 4, borderRadius: 2, marginTop: 4, marginBottom: 5, overflow: "hidden" },
  framdriftFyll: { height: 4, borderRadius: 2 },
  tid: { fontSize: 20, fontWeight: "600", fontVariant: ["tabular-nums"] },
  merker: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 14, rowGap: 2 },
  ulest: { position: "absolute", top: 9, right: 10, width: 11, height: 11, borderRadius: 6, borderWidth: 2 },
  ikonknapp: { alignItems: "center", justifyContent: "center" },
  lagmeny: { borderCurve: "continuous", position: "absolute", width: 200, padding: 8, gap: 4 },
  lagvalg: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 10 },
  merkevalg: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 4 },
  overskrift: { fontSize: 15, fontWeight: "600" },
  bunn: { position: "absolute", left: 0, right: 0, bottom: 0 },
  under: { position: "absolute", top: "100%", left: 0, right: 0, height: 600 },
  ark: { borderCurve: "continuous", paddingHorizontal: 20, gap: 12, borderTopWidth: StyleSheet.hairlineWidth },
  bareKnapp: { paddingHorizontal: 16 },
  kartfot: { marginHorizontal: 8, marginBottom: 8, flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", gap: 6 },
  logo: { paddingLeft: 5, paddingRight: 8, paddingVertical: 4, borderRadius: 8 },
  kreditering: { flexShrink: 1, fontSize: 11, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: "hidden" },
  omtrentlig: { marginLeft: "auto", fontSize: 14, fontWeight: "600", paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10, overflow: "hidden" },
  pilKnapp: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  nesteRad: { flexDirection: "row", alignItems: "center", gap: 12 },
  stedNavn: { fontSize: 26, fontWeight: "700", letterSpacing: -0.6 },
  knapperad: { flexDirection: "row", gap: 10 },
  del: { flex: 1, gap: 4, alignItems: "center", justifyContent: "center" },
  halvTekst: { fontSize: 17, fontWeight: "600" },
  skilt: { alignItems: "center", maxWidth: 220 },
  skiltTekst: { fontSize: 15, fontWeight: "600", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  skiltPinne: { width: 3, height: 10 },
  skiltFot: { width: 22, height: 22, borderRadius: 11, borderWidth: 3.5 },
  grunner: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  grunn: { flexGrow: 1, flexBasis: "45%", alignItems: "center", justifyContent: "center" },
  sporsmal: { paddingTop: 20, gap: 10 },
  iFart: { flexDirection: "row", alignItems: "center", gap: 16, paddingTop: 20, paddingBottom: 6 },
  pil: { width: 76, height: 76, borderRadius: 38, alignItems: "center", justifyContent: "center" },
  avstand: { fontSize: 48, lineHeight: 54, fontWeight: "700", letterSpacing: -1.6, fontVariant: ["tabular-nums"] },
  minutter: { fontSize: 24, fontWeight: "500", letterSpacing: -0.4 },
});
