// Den nye rutetegneren: kartet er arbeidsflaten, og én bevegelse gjør alt. Et drag langs en vei er veien, gjennom steder er
// det stedene, og rundt noe er det en plass (strek.ts). Et trykk tar med det man trykker på.
// Alt som bygges ligger i én plan (plan.ts) med angre og gjenta, og lagres samlet.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import type { Geometry, LineString, Position } from "geojson";
import type { LngLatBoundsLike } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Ikon, type IkonNavn } from "../../../ikoner";
import { adresseVed } from "../../../kart/Adressesok";
import { erNaer, type Bitt } from "../../../kart/biter";
import { festTil } from "../../../kart/flatefinner";
import { alleDeler, byttRing, delVed, formerAv, geometriAvFormer, utenDel, type Form } from "../../../kart/former";
import { avgrensning, GeoJsonLag, Kart, useKart } from "../../../kart/Kart";
import { kjorestrekLag, klikkbareStedLag, ruteStedLag, tegneLag, veirodeLag } from "../../../kart/lag";
import type { Treff } from "../../../kart/Kartsok";
import { Markor } from "../../../kart/Markor";
import { Punktredigering } from "../../../kart/Punktredigering";
import { medlemmerQuery } from "../../../lib/brukere";
import { kunderQuery, lagreRute, lagreSted, leggIListe, ruterQuery, stederQuery, veierIOmrade } from "../../../lib/drift";
import { arealM2, avstandM, lengdeM, midtpunkt, punktIRing, visAreal, visMeter } from "../../../lib/geo";
import { erStorSkjerm, useStorSkjerm } from "../../../lib/skjerm";
import { maskinerQuery } from "../../../lib/maskiner";
import { visMelding } from "../../../lib/melding";
import { flyttElement, foreslaRekkefolge } from "../../../lib/rekkefolge";
import { stedPunkt } from "../../../lib/rute";
import { visMinutter } from "../../../lib/tekst";
import type { Rute, Sted } from "../../../lib/typer";
import { useUlagret } from "../../../lib/ulagret";
import { nyId } from "../../../lib/uuid";
import { ruteTegnerRoute } from "../../../router";
import { ErrorText, Laster, PrimaryButton, SecondaryButton, Switch, TextButton } from "../../../ui";
import { Velger } from "../../../Velger";
import { stedGeometri, stedInn } from "../../steder/felles";
import { useKjorevei } from "../kjorevei";
import { settSlettet } from "../slettRute";
import { TilgangVarsel } from "../Tilgang";
import { Ark, ARK_TOPP } from "./Ark";
import { Lupe } from "./Lupe";
import { Eksempler } from "./Eksempler";
import { MerOmRuta } from "./MerOmRuta";
import { Naboer } from "./Naboer";
import { navnPa, Penn, roligBevegelse, veiVed, type Bitvalg } from "./Penn";
import { medBiter, utenBit } from "./plassform";
import {
  ender, erOmradeGeo, fraLagret, planFra, sammen, settInn, strekk, useHistorie, veiMeter,
  formet, slaSammen, type Nyttsteg, type Plan, type Steg, type Veisteg,
} from "./plan";
import { Sok } from "./Sok";
import { Stegliste } from "./Stegliste";
import type { Stedpunkt, Tolkning } from "./strek";
import { useVeinett } from "./useVeinett";
import { Valgtkort } from "./Valgtkort";
import { Veihandtak } from "./Veihandtak";

export function Rutetegner() {
  const { id } = ruteTegnerRoute.useParams();
  const ruter = useQuery(ruterQuery);
  const steder = useQuery(stederQuery);
  const ny = id === "ny";
  // Planen fylles én gang og lagrer hele rekkefølgen, så den må vente på ferske data.
  const [fersk, setFersk] = useState(false);
  const hentet = !ruter.isFetching && !steder.isPending;
  useEffect(() => {
    if (hentet) setFersk(true);
  }, [hentet]);
  if (!fersk) return <Laster />;
  const rute = ny ? null : ruter.data?.find((r) => r.id === id);
  if (!ruter.data || !steder.data || rute === undefined)
    return <ErrorText>{(ruter.error ?? steder.error)?.message ?? "Fant ikke ruta."}</ErrorText>;
  return <Tegner key={id} rute={rute} ruter={ruter.data} steder={steder.data.filter((s) => !s.archived)} />;
}

/** Slutter forrige vei nærmere enn dette (meter) der den nye begynner, er det samme vei. */
const SKJOT_M = 12;
const flereForst = { steder: "steder", vei: "Vei", omrade: "Ny plass", veier: "Veiene inni", fri: "Fri strek", flate: "Ny plass", punkt: "Bare et punkt" };
/** Så langt fra trykket (meter) kan kanten ligge når et hjørne fester seg. */
const FEST_M = 2.5;
/** Så nært går kartet når det viser én adresse eller én plass. */
const NAER = 17;

/** Hva som skal skje når ruta er lagret. */
type Etterpa = { slag: "lagre" } | { slag: "kopi" } | { slag: "del"; keys: ReadonlySet<string>; navn: string };

/** Hjørnene man setter selv, og steget de gjelder. */
interface Hjornetegning {
  key: string;
  p: Position[];
}

/** Det siste som ble tegnet, og de andre måtene det kunne forstås på. */
interface Sistestrek {
  nr: number;
  alle: Tolkning[];
  valgt: number;
  /** Ruta slik den var før streken. */
  for_: Plan;
  etter: string | null;
}

function Tegner({ rute, ruter, steder: lagrede }: { rute: Rute | null; ruter: Rute[]; steder: Sted[] }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const h = useHistorie<Plan>(() => planFra(rute, `Rute ${ruter.length + 1}`));
  const { navn, steg, former: nyeFormer, slatt } = h.na;
  const [start] = useState(h.na);
  const [sjafor, setSjafor] = useState(rute?.assignment.user_id ?? "");
  const [maskin, setMaskin] = useState(rute?.assignment.equipment_id ?? "");
  const endret = h.na !== start || sjafor !== (rute?.assignment.user_id ?? "") || maskin !== (rute?.assignment.equipment_id ?? "");
  const ulagret = useUlagret(endret);
  // Et sted som har fått ny form her, vises med den, men lagres først sammen med ruta.
  const steder = useMemo(() => lagrede.map((s) => (nyeFormer[s.id] ? { ...s, geometry: nyeFormer[s.id] as never } : s)), [lagrede, nyeFormer]);

  // En ny rute begynner med pennen. Åpner man en som finnes, vil man gjerne se seg om først.
  const [penn, setPenn] = useState(!rute);
  const [holder, setHolder] = useState(false);
  const [sisteStrek, setSisteStrek] = useState<Sistestrek | null>(null);
  const strekNr = useRef(0);
  /** Hvert drag i et punkt er ett steg i Angre. */
  const dragNr = useRef(0);
  const [harTegnet, setHarTegnet] = useState(false);
  const [valgt, setValgt] = useState<string | null>(null);
  const [hjorner, setHjorner] = useState<Hjornetegning | null>(null);
  // Neste sted, vei eller område settes inn etter dette steget. Null er bakerst.
  const [etter, setEtter] = useState<string | null>(null);
  // På telefon er lista brettet sammen, så kartet får plassen.
  const [listeApen, setListeApen] = useState(false);
  const [fokus, setFokus] = useState<{ nokkel: string; avgrens: LngLatBoundsLike; maksZoom?: number } | null>(null);

  const [mer, setMer] = useState(false);
  // Når ruta deles: stegene som skal over i den nye, og hva den skal hete.
  const [deling, setDeling] = useState<{ keys: ReadonlySet<string>; navn: string } | null>(null);

  const nett = useVeinett();

  const kunder = useQuery(kunderQuery);
  const medlemmer = useQuery(medlemmerQuery);
  const sjaforer = useMemo(
    () => (medlemmer.data ?? []).filter((m) => m.role !== "kunde").map((m) => ({ id: m.id, navn: m.name, detalj: m.email })),
    [medlemmer.data],
  );
  const maskiner = useQuery(maskinerQuery);
  const maskinValg = useMemo(() => (maskiner.data ?? []).map((m) => ({ id: m.id, navn: m.name, detalj: m.reg_number ?? m.category ?? undefined })), [maskiner.data]);
  const kundeValg = useMemo(() => (kunder.data ?? []).map((k) => ({ id: k.id, navn: k.name, detalj: k.address ?? undefined })), [kunder.data]);

  const stedkart = useMemo(() => new Map(steder.map((s) => [s.id, s])), [steder]);
  const punktFor = (id: string) => stedPunkt(stedkart.get(id));
  // Steder som er slettet etter at ruta ble laget, er ikke med lenger.
  const synlige = useMemo(() => steg.filter((s) => s.type !== "sted" || stedkart.has(s.key)), [steg, stedkart]);
  const nummer = useMemo(() => new Map(synlige.filter((s) => s.type !== "vei").map((s, i) => [s.key, i + 1])), [synlige]);
  const etterIndeks = etter ? synlige.findIndex((s) => s.key === etter) : -1;
  const plass = etterIndeks < 0 ? synlige.length : etterIndeks + 1;
  const nesteNr = synlige.slice(0, plass).filter((s) => s.type !== "vei").length + 1;
  const fra = plass > 0 ? (ender(synlige[plass - 1], punktFor)?.[1] ?? null) : null;
  const valgtSteg = valgt ? synlige.find((s) => s.key === valgt) : undefined;
  const valgtGeo = valgtSteg?.type === "sted" ? stedGeometri(stedkart.get(valgtSteg.key)!) : valgtSteg?.type === "nytt" ? valgtSteg.geometry : null;
  const valgtPlass = useMemo(() => (valgt && valgtGeo && erOmradeGeo(valgtGeo) ? { key: valgt, geometry: valgtGeo } : null), [valgt, valgtGeo]);
  // En flate fra kartet har mange hjørner og passer som regel. Da kommer punktene først når man ber om dem.
  const [justerer, setJusterer] = useState<string | null>(null);
  const former = useMemo(() => (valgtPlass ? formerAv(valgtPlass.geometry) : []), [valgtPlass?.geometry]);
  // Bitene i kartet som ligger inntil. Når det er noen, er det de man trykker på, og punktene kommer når man ber om dem.
  const [antallNaboer, setAntallNaboer] = useState(0);
  // Tipset i kartet går videre når man har gjort det.
  const [laert, setLaert] = useState({ med: false, bort: false });
  const flyttPunkter = valgtPlass !== null && justerer === valgtPlass.key;
  const skjulPunkter = former.flat(2).length > 12 || antallNaboer > 0;
  const visPunkter = valgtPlass !== null && (flyttPunkter || !skjulPunkter);
  const oyVed = (p: Position) => {
    const del = delVed(former, p);
    return del && del.ring > 0 ? del : null;
  };

  const endreSteg = (fn: (s: Steg[]) => Steg[], samle?: string) => {
    setSisteStrek(null);
    h.endre((p) => ({ ...p, steg: fn(p.steg) }), samle);
  };
  /** Legger til, og neste havner etter det siste av dem når man bygger midt i ruta. */
  function leggTil(nye: Steg[]) {
    if (!nye.length) return;
    endreSteg((s) => settInn(s, nye, etter));
    if (etter) setEtter(nye.at(-1)!.key);
    setValgt(null);
  }
  function taUt(key: string) {
    const i = synlige.findIndex((s) => s.key === key);
    if (etter === key) setEtter(synlige[i - 1]?.key ?? null);
    endreSteg((s) => s.filter((x) => x.key !== key));
    if (valgt === key) setValgt(null);
  }

  // --- Fra bevegelse til steg ---
  const veiFra = (linje: Position[]): Veisteg => {
    const geometry: LineString = { type: "LineString", coordinates: linje };
    return { type: "vei", key: nyId(), slag: "jobb", navn: "", geometry, ...fraLagret(geometry) };
  };
  /** Begynner den nye veien der den forrige slutter, blir de én vei. Da kan man løfte fingeren uten å miste tråden. */
  function skjot(foran: Steg | undefined, v: Veisteg): Veisteg | null {
    if (foran?.type !== "vei" || foran.slag !== v.slag || !foran.deler.length || !v.deler.length) return null;
    const a = sammen(foran.deler);
    const b = sammen(v.deler);
    const naer = (p: Position, q: Position) => avstandM(p, q) < SKJOT_M;
    const linje =
      naer(a.at(-1)!, b[0]) ? [...a, ...b]
      : naer(a.at(-1)!, b.at(-1)!) ? [...a, ...b.slice().reverse()]
      : null;
    return linje && { ...foran, ...veiFra(sammen([linje])), key: foran.key, navn: foran.navn };
  }
  /** Navnet kommer fra adressen like ved, hvis ingen har skrevet noe i mellomtiden. */
  function navngi(s: Nyttsteg | Veisteg) {
    void adresseVed(midtpunkt(s.geometry)!).then((a) => {
      if (!a) return;
      h.rett((p) => ({
        ...p,
        steg: p.steg.map((x) =>
          x.key !== s.key || x.type === "sted" || x.navn !== s.navn ? x
          : x.type === "vei" ? { ...x, navn: a.vei }
          : { ...x, navn: a.adresse, adresse: a.adresse }),
      }));
    });
  }
  const nyttSted = (geometry: Geometry, navn?: string): Nyttsteg => ({
    type: "nytt", key: nyId(), geometry, kunde: "", adresse: navn ?? null,
    navn: navn ?? (erOmradeGeo(geometry) ? "Ny plass" : "Nytt sted"),
    slag: erOmradeGeo(geometry) ? "parkering" : "privat",
  });
  function leggTilVei(linje: Position[]) {
    const v = veiFra(linje);
    const foran = synlige[plass - 1];
    const hel = skjot(foran, v);
    if (hel) return endreSteg((s) => s.map((x) => (x.key === hel.key ? hel : x)));
    leggTil([v]);
    navngi(v);
  }

  function bruk(alle: Tolkning[], valg: number, for_: Plan, etterKey: string | null, nr: number) {
    const t = alle[valg];
    const samle = `strek${nr}`;
    const settSammen = (nye: Steg[]) => {
      h.endre(() => ({ ...for_, steg: settInn(for_.steg, nye, etterKey) }), samle);
      setEtter(etterKey && nye.length ? nye.at(-1)!.key : etterKey);
      setSisteStrek({ nr, alle, valgt: valg, for_, etter: etterKey });
    };
    if (t.slag === "form") {
      h.endre(() => formet(for_, t.key, t.geometry), samle);
      setValgt(t.key);
      return setSisteStrek({ nr, alle, valgt: valg, for_, etter: etterKey });
    }
    setValgt(null);
    if (t.slag === "steder") {
      let id = t.id;
      if (t.ring) {
        // En runde har ingen rekkefølge, så den tar det nærmeste først fra der ruta er kommet til.
        const punkter = id.map(punktFor);
        id = (fra ? foreslaRekkefolge([fra, ...punkter]).flatMap((i) => (i ? [i - 1] : [])) : foreslaRekkefolge(punkter)).map((i) => t.id[i]);
      }
      return settSammen(id.map((key) => ({ type: "sted", key })));
    }
    if (t.slag === "omrade" || t.slag === "flate" || t.slag === "punkt") {
      const s = nyttSted(t.slag === "punkt" ? { type: "Point", coordinates: t.p } : geometriAvFormer([t.slag === "flate" ? t.form : [t.ring]]));
      settSammen([s]);
      setValgt(s.key);
      return navngi(s);
    }
    if (t.slag === "vei" || t.slag === "fri") {
      const v = veiFra(t.linje);
      const i = etterKey ? for_.steg.findIndex((s) => s.key === etterKey) : for_.steg.length - 1;
      const foran = for_.steg[i];
      const hel = skjot(foran, v);
      if (!hel) {
        settSammen([v]);
        return navngi(v);
      }
      h.endre(() => ({ ...for_, steg: for_.steg.map((s) => (s.key === hel.key ? hel : s)) }), samle);
      return setSisteStrek({ nr, alle, valgt: valg, for_, etter: etterKey });
    }
    visMelding("Henter veiene …");
    veierIOmrade([...t.ring, t.ring[0]]).then(
      (r) => {
        const linjer = r.roads
          .filter((v) => !/fortau|gang|gågate|sykkel|trapp|ferje/i.test(v.kind ?? ""))
          .map((v) => (v.geometry as unknown as LineString).coordinates);
        if (!linjer.length) return visMelding("Fant ingen veier inni streken");
        const v: Veisteg = { type: "vei", key: nyId(), slag: "jobb", navn: "", geometry: { type: "MultiLineString", coordinates: linjer }, anker: [], deler: [] };
        settSammen([v]);
        setValgt(v.key);
        navngi(v);
      },
      (e: Error) => visMelding(e.message),
    );
  }

  /** Ett trykk fant hele flaten. Var en ny plass valgt, kan flaten høre til den. */
  function nyFlate(p: Position, form: Form) {
    const alle: Tolkning[] = [{ slag: "flate", form, m2: arealM2(form[0]), p }];
    // Er et sted uten form valgt, kan dette være plassen der. Et lagret sted må ligge på flaten for at det skal være det første svaret.
    if (valgtSteg && valgtGeo?.type === "Point")
      alle[valgtSteg.type === "nytt" || punktIRing(form[0], valgtGeo.coordinates) ? "unshift" : "push"]({ slag: "form", key: valgtSteg.key, navn: `Plassen til ${nummer.get(valgtSteg.key)}`, geometry: geometriAvFormer([form]), bort: null, m2: 0 });
    // En flate like ved plassen som er valgt, hører til den. Lenger unna er det en ny.
    if (valgtPlass)
      alle[erNaer(former, form) ? "unshift" : "push"]({ slag: "form", key: valgtPlass.key, navn: `Samme plass som ${nummer.get(valgtPlass.key)}`, geometry: medBiter(valgtPlass.geometry, [form]), bort: null, m2: 0 });
    alle.push({ slag: "punkt", p });
    bruk(alle, 0, h.na, etter, ++strekNr.current);
    // På telefon legger kortet seg over kartet, så plassen flyttes opp i det som er igjen.
    const avgrens = erStorSkjerm() ? null : avgrensning([geometriAvFormer([form])]);
    if (avgrens) setFokus({ nokkel: `flate${strekNr.current}`, avgrens, maksZoom: NAER });
  }
  function trykkBit(p: Position, { bit, hva }: Bitvalg) {
    if (!valgtPlass || hva === "ny") return nyFlate(p, bit.form);
    if (hva === "med") return taMed(p, bit);
    const geometry = utenBit(valgtPlass.geometry, bit.form);
    if (!geometry) return;
    settForm(valgtPlass.key, geometry);
    setSisteStrek(null);
    setLaert((l) => ({ ...l, bort: true }));
  }
  function taMed(p: Position, bit: Bitt) {
    if (!valgtPlass) return;
    const geometry = medBiter(valgtPlass.geometry, [bit.form]);
    const alle: Tolkning[] = [
      { slag: "form", key: valgtPlass.key, navn: `Med i ${nummer.get(valgtPlass.key)}`, geometry, bort: null, m2: 0 },
      { slag: "flate", form: bit.form, m2: bit.m2, p },
    ];
    bruk(alle, 0, h.na, etter, ++strekNr.current);
    setLaert((l) => ({ ...l, med: true }));
  }
  function settForm(key: string, geometry: Geometry, samle?: string) {
    setSisteStrek(null);
    h.endre((p) => formet(p, key, geometry), samle);
  }

  // --- Hjørnene man setter selv ---
  function begynnHjorner(key: string) {
    setSisteStrek(null);
    setListeApen(false);
    setHjorner({ key, p: [] });
  }
  function nyttHjorne(p: Position) {
    // Hjørnet kommer med en gang, og glir til kanten når den er funnet.
    setHjorner((x) => x && { ...x, p: [...x.p, p] });
    void festTil(p, FEST_M).then((q) => setHjorner((x) => x && { ...x, p: x.p.map((r) => (r === p ? q : r)) }));
  }
  function ferdigHjorner() {
    if (!hjorner || hjorner.p.length < 3) return;
    const geometry = geometriAvFormer([[hjorner.p]]);
    settForm(hjorner.key, geometry);
    setHjorner(null);
  }
  /** Plassen man setter hjørnene på, eller veiene som skal flyttes når ruta deles. */
  const merketGeo = useMemo(() => {
    const former: Geometry[] = hjorner
      ? hjorner.p.length > 1 ? [hjorner.p.length > 2 ? geometriAvFormer([[hjorner.p]]) : { type: "LineString", coordinates: hjorner.p }] : []
      : synlige.flatMap((s) => (s.type === "vei" && deling?.keys.has(s.key) ? [s.geometry] : []));
    return { type: "FeatureCollection" as const, features: former.map((geometry) => ({ type: "Feature" as const, properties: { del: "form" }, geometry })) };
  }, [hjorner, deling?.keys, synlige]);

  // --- Deling og sammenslåing ---
  const veksle = (key: string) =>
    setDeling((d) => {
      if (!d) return d;
      const keys = new Set(d.keys);
      if (!keys.delete(key)) keys.add(key);
      return { ...d, keys };
    });
  const innenfor = (ring: Position[]) =>
    synlige.filter((s) => {
      const p = s.type === "sted" ? punktFor(s.key) : midtpunkt(s.geometry);
      return p && punktIRing(ring, p);
    });
  function begynnDeling() {
    setValgt(null);
    setSisteStrek(null);
    setEtter(null);
    setMer(false);
    setListeApen(false);
    setPenn(true);
    setDeling({ keys: new Set(), navn: `${navn.trim() || "Rute"} 2` });
  }
  function leggInn(annen: Rute) {
    const for_ = synlige.length;
    const ny = slaSammen(h.na, annen);
    setSisteStrek(null);
    h.endre(() => ny);
    setMer(false);
    const antall = ny.steg.filter((s) => s.type !== "sted" || stedkart.has(s.key)).length - for_;
    visMelding(antall ? `La til ${antall} fra ${annen.name}` : `Alt fra ${annen.name} er med fra før`);
  }

  function trykkSted(id: string) {
    if (nummer.has(id)) return setValgt((v) => (v === id ? null : id));
    leggTil([{ type: "sted", key: id }]);
  }
  function velgSteg(key: string) {
    setSisteStrek(null);
    setValgt((v) => (v === key ? null : key));
  }
  function nyAdresse(t: Treff) {
    const s = nyttSted({ type: "Point", coordinates: [t.lon, t.lat] }, t.tekst);
    leggTil([s]);
    setValgt(s.key);
    setListeApen(false);
    setFokus({ nokkel: s.key, avgrens: [[t.lon - 0.001, t.lat - 0.0005], [t.lon + 0.001, t.lat + 0.0005]], maksZoom: NAER });
  }

  function kortest() {
    // Stedene bytter plass med hverandre. Veiene mellom dem blir stående.
    endreSteg((alle) => {
      const s = alle.filter((x) => x.type !== "vei");
      const ny = foreslaRekkefolge(s.map((x) => ender(x, punktFor)?.[0] ?? null)).map((i) => s[i]);
      let k = 0;
      return alle.map((x) => (x.type === "vei" ? x : ny[k++]));
    });
  }

  // --- Kjøreveien mellom stegene ---
  const par = useMemo(() => {
    const e = synlige.flatMap((s) => ender(s, punktFor) ?? []).reduce<[Position, Position][]>((l, p, i) => (i % 2 ? (l[l.length - 1][1] = p, l) : [...l, [p, p]]), []);
    return e.slice(1).map((x, i): [Position, Position] => [e[i][1], x[0]]).filter(([a, b]) => avstandM(a, b) > 5);
  }, [synlige, stedkart]);
  const { linjer: fraServer, venter: venterPaaServer } = useKjorevei(par);
  // Uten kjørevei fra serveren regner vi den ut selv, av de samme veiene som streken følger når man tegner.
  const mangler = !venterPaaServer && fraServer.some((l) => !l);
  useEffect(() => {
    if (mangler) par.forEach((p, i) => fraServer[i] || nett.hent(p));
  }, [mangler, par]);
  const linjer = useMemo(
    () =>
      par.map(([a, b], i) => {
        if (fraServer[i] || !mangler) return fraServer[i];
        const s = strekk(nett.bil, { p: a, m: 100 }, { p: b, m: 100 });
        return s.fulgte ? [a, ...s.linje, b] : null;
      }),
    [par, mangler, fraServer.filter(Boolean).length, nett.versjon],
  );
  const antallKjente = linjer.filter(Boolean).length;
  const kjoreGeo = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: par.map((p, i) => ({
        type: "Feature" as const,
        properties: { luft: !linjer[i] },
        geometry: { type: "LineString" as const, coordinates: linjer[i] ?? p },
      })),
    }),
    [linjer],
  );
  const kjoreMeter = par.length > 0 && antallKjente === par.length ? kjoreGeo.features.reduce((n, x) => n + lengdeM(x.geometry.coordinates), 0) : null;
  const jobbMeter = synlige.reduce((n, s) => n + (s.type === "vei" ? veiMeter(s.geometry) : 0), 0);
  const minutter = synlige.reduce((n, s) => n + (s.type === "sted" ? (stedkart.get(s.key)?.plan_minutes ?? stedkart.get(s.key)?.typical_minutes ?? 0) : 0), 0);

  // --- Kartlag ---
  const stedGeo = useMemo(() => {
    const paAndre = new Set(ruter.filter((r) => !r.archived && r.id !== rute?.id).flatMap((r) => r.site_ids));
    return {
      type: "FeatureCollection" as const,
      features: [
        ...steder.flatMap((s) => {
          const geometry = stedGeometri(s);
          const tilstand = nummer.has(s.id) ? "med" : paAndre.has(s.id) ? "andre" : "uten";
          return geometry ? [{ type: "Feature" as const, properties: { id: s.id, tilstand }, geometry }] : [];
        }),
        ...synlige.flatMap((s) => (s.type === "nytt" ? [{ type: "Feature" as const, properties: { id: s.key, tilstand: "med" }, geometry: s.geometry }] : [])),
      ],
    };
  }, [steder, synlige, nummer, ruter, rute?.id]);
  const veiGeo = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: synlige.flatMap((s) => (s.type === "vei" ? [{ type: "Feature" as const, properties: { kind: s.slag, id: s.key }, geometry: s.geometry }] : [])),
    }),
    [synlige],
  );
  const visKjore = useInntegning(kjoreGeo);
  const stedpunkter = useMemo(
    () => steder.flatMap((s): Stedpunkt[] => {
      const p = stedPunkt(s);
      return p ? [{ id: s.id, p, med: nummer.has(s.id) }] : [];
    }),
    [steder, nummer],
  );
  const omfang = useMemo(() => {
    const geo = (s: Steg) => (s.type === "sted" ? (stedkart.get(s.key) ? stedGeometri(stedkart.get(s.key)!) : null) : s.geometry);
    return avgrensning(start.steg.length ? start.steg.map(geo) : steder.map(stedGeometri));
  }, []);
  function visSteg(s: Steg) {
    const g = s.type === "sted" ? stedGeometri(stedkart.get(s.key)!) : s.geometry;
    const avgrens = avgrensning([g]);
    if (avgrens) setFokus({ nokkel: `${s.key}-${Date.now()}`, avgrens });
  }

  // --- Lagring ---
  // Den nye ruta når man deler eller kopierer. Feiler noe etterpå, brukes den om igjen ved neste forsøk.
  const nyRute = useRef<{ slag: Etterpa["slag"]; id: string } | null>(null);
  const lagre = useMutation({
    meta: { melding: (e: unknown) => ({ lagre: "Ruta er lagret", kopi: "Ruta er kopiert", del: "Ruta er delt i to" })[(e as Etterpa).slag] },
    mutationFn: async (e: Etterpa) => {
      let alle: Steg[] = synlige.map((s) => (s.type === "nytt" && !s.navn.trim() ? { ...s, navn: erOmradeGeo(s.geometry) ? "Ny plass" : "Nytt sted" } : s));
      let flyttes = e.slag === "del" ? e.keys : new Set<string>();
      for (const [id, geometry] of Object.entries(nyeFormer)) {
        const for_ = lagrede.find((s) => s.id === id);
        if (for_) leggIListe(qc, "steder", await lagreSted(id, { ...stedInn(for_), geometry: geometry as never, lat: null, lon: null }));
      }
      for (const n of alle.filter((s) => s.type === "nytt")) {
        const p = midtpunkt(n.geometry)!;
        const sted = await lagreSted(null, {
          name: n.navn,
          kind: n.slag,
          address: n.adresse,
          customer_id: n.kunde || null,
          ...(n.geometry.type === "Point" ? { lon: p[0], lat: p[1] } : { geometry: n.geometry as never }),
        });
        // Bytt utkastet med en gang. Feiler noe lenger ned, lages det ikke to ganger neste gang.
        qc.setQueryData<Sted[]>(stederQuery.queryKey, (l) => l && [...l, sted]);
        const bytt = (l: Steg[]) => l.map((s): Steg => (s.key === n.key ? { type: "sted", key: sted.id } : s));
        alle = bytt(alle);
        h.rett((x) => ({ ...x, steg: bytt(x.steg) }));
        if (flyttes.has(n.key)) {
          flyttes = new Set([...flyttes, sted.id]);
          setDeling((d) => d && { ...d, keys: flyttes });
        }
      }
      const send = async (id: string | null, navn: string, l: Steg[], tildelt: { user_id: string | null; equipment_id: string | null }) => {
        const site_ids = l.flatMap((s) => (s.type === "sted" ? [s.key] : []));
        const v = l.filter((s): s is Veisteg => s.type === "vei");
        const lagret = await lagreRute(id, {
          name: navn.trim(),
          site_ids,
          roads: v.map((s) => ({ kind: s.slag, name: s.navn.trim() || null, geometry: s.geometry })),
          steps: l.map((s) => (s.type === "vei" ? { kind: "vei" as const, index: v.indexOf(s) } : { kind: "sted" as const, index: site_ids.indexOf(s.key) })),
          assignment: tildelt,
          archived: false,
        });
        leggIListe(qc, "ruter", lagret);
        return lagret;
      };
      const ingen = { user_id: null, equipment_id: null };
      // Den nye først: stopper det halvveis, står noe på to ruter, men ingenting er borte.
      const lagNy = async (navn: string, l: Steg[]) => {
        const ny = await send(nyRute.current?.slag === e.slag ? nyRute.current.id : null, navn, l, ingen);
        nyRute.current = { slag: e.slag, id: ny.id };
        return ny;
      };
      const ny = e.slag === "del" ? await lagNy(e.navn, alle.filter((s) => flyttes.has(s.key))) : null;
      const denne = await send(rute?.id ?? null, navn, alle.filter((s) => !flyttes.has(s.key)), { user_id: sjafor || null, equipment_id: maskin || null });
      for (const s of slatt.filter((x) => x.slett)) await settSlettet(qc, s.id, true);
      if (e.slag === "kopi") return lagNy(`${navn.trim()} (kopi)`, alle);
      return ny ?? denne;
    },
    onSuccess: (lagret, e) => {
      void qc.invalidateQueries({ queryKey: ["steder"] });
      if (slatt.some((x) => x.slett)) void qc.invalidateQueries({ queryKey: ["ruter"] });
      ulagret.slipp();
      if (e.slag === "kopi") void navigate({ to: "/ruter/$id/tegn", params: { id: lagret.id } });
      else void navigate({ to: "/ruter", search: { rute: lagret.id } });
    },
  });
  const lagreRuta = () => lagre.mutate({ slag: "lagre" });

  // --- Taster ---
  const angre = () => {
    if (hjorner) return setHjorner(hjorner.p.length ? { ...hjorner, p: hjorner.p.slice(0, -1) } : null);
    setSisteStrek(null);
    h.angre();
  };
  const gjenta = () => {
    setSisteStrek(null);
    h.gjenta();
  };
  const tast = useRef<(e: KeyboardEvent) => void>(() => {});
  tast.current = (e) => {
    if (e.type === "keyup") {
      if (e.key === " ") setHolder(false);
      return;
    }
    if (e.defaultPrevented) return;
    const mal = e.target as HTMLElement | null;
    if (mal?.closest("input, textarea, select, [role=listbox], dialog, [role=alertdialog]")) return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (k === "z" && !e.shiftKey) angre();
      else if (k === "z" || k === "y") gjenta();
      else return;
    } else if (hjorner) {
      if (k === "escape") setHjorner(null);
      else if (k === "enter") ferdigHjorner();
      else if (k === "backspace" || k === "delete") angre();
      else return;
    } else if (deling && k === "escape") setDeling(null);
    else if (k === "t") setPenn(!penn);
    else if (k === " " && !mal?.closest("button, a, [role=button]")) setHolder(true);
    else if (k === "escape") {
      if (valgtSteg) setValgt(null);
      else if (sisteStrek) setSisteStrek(null);
      else if (etter) setEtter(null);
      else if (penn) setPenn(false);
      else return;
    } else if ((k === "delete" || k === "backspace") && valgt && !deling) taUt(valgt);
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const ved = (e: KeyboardEvent) => tast.current(e);
    const slipp = () => setHolder(false);
    window.addEventListener("keydown", ved);
    window.addEventListener("keyup", ved);
    window.addEventListener("blur", slipp);
    return () => {
      window.removeEventListener("keydown", ved);
      window.removeEventListener("keyup", ved);
      window.removeEventListener("blur", slipp);
    };
  }, []);

  const kandidater = useMemo(() => {
    const kundenavn = new Map((kunder.data ?? []).map((k) => [k.id, k.name]));
    return steder
      .filter((s) => !nummer.has(s.id))
      .map((s) => {
        const p = stedPunkt(s);
        const m = fra && p ? avstandM(fra, p) : null;
        const detalj = [s.customer_id && kundenavn.get(s.customer_id), s.address, m !== null && `${visMeter(Math.round(m))} unna`].filter(Boolean).join(" · ");
        return { id: s.id, navn: s.name, detalj: detalj || undefined, m };
      })
      .sort((a, b) => (a.m ?? 0) - (b.m ?? 0));
  }, [steder, nummer, fra?.[0], fra?.[1], kunder.data]);

  const sum = [
    (nummer.size > 0 || !jobbMeter) && `${nummer.size} ${nummer.size === 1 ? "sted" : "steder"}`,
    jobbMeter > 0 && `${visMeter(Math.round(jobbMeter))} vei`,
    minutter > 0 && `ca. ${visMinutter(minutter)}`,
    kjoreMeter !== null && `${visMeter(Math.round(kjoreMeter))} kjøring`,
  ].filter(Boolean);
  const i = valgtSteg ? synlige.indexOf(valgtSteg) : -1;
  // En av rutene ville blitt tom hvis ingenting eller alt flyttes.
  const kanDele = !!deling?.navn.trim() && deling.keys.size > 0 && synlige.some((s) => !deling.keys.has(s.key));
  const lagreKnapp = !navn.trim() || lagre.isPending;

  const storSkjerm = useStorSkjerm();
  const valgtkort = valgtSteg && !hjorner && !deling && (
    <Valgtkort
      key={valgtSteg.key}
      steg={valgtSteg}
      sted={valgtSteg.type === "sted" ? stedkart.get(valgtSteg.key) : undefined}
      nr={nummer.get(valgtSteg.key)}
      forst={i === 0}
      sist={i === synlige.length - 1}
      kunder={kundeValg}
      onEndre={(ny, samle) => endreSteg((l) => l.map((x) => (x.key === ny.key ? ny : x)), samle)}
      onFlytt={(d) => endreSteg(() => flyttElement(synlige, i, i + d))}
      onEtter={() => (setEtter(valgtSteg.key), setValgt(null))}
      onTaUt={() => taUt(valgtSteg.key)}
      punkter={valgtPlass && skjulPunkter ? visPunkter : null}
      naboer={flyttPunkter ? 0 : antallNaboer}
      onPunkter={() => setJusterer(visPunkter ? null : valgtSteg.key)}
      onHjorner={() => begynnHjorner(valgtSteg.key)}
      onLukk={() => setValgt(null)}
    />
  );

  return (
    // Kartet ligger under alt og endrer aldri størrelse, ellers ville det flyttet seg mens man tegner.
    <div className="absolute inset-x-0 top-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] overflow-hidden bg-bg md:bottom-0">
      {ulagret.dialog}
      <Kart
        className="h-full rounded-none! [&_canvas]:outline-none max-lg:[&_.maplibregl-ctrl-bottom-right]:bottom-24 max-lg:[&_.maplibregl-ctrl-group]:hidden"
        sok={false}
        avgrens={omfang}
        zoomTil={fokus}
        dekket={() => (erStorSkjerm() ? { venstre: 370, bunn: 90 } : { venstre: 0, bunn: valgt ? 310 : 170 })}
        kartvalg="right-14 bottom-3 max-lg:hidden"
      >
        <GeoJsonLag id="kjorestrek" data={visKjore} lag={kjorestrekLag("kjorestrek")} />
        <GeoJsonLag id="veiroder" data={veiGeo} lag={veirodeLag("veiroder")} />
        {valgtPlass && !hjorner && !deling && !flyttPunkter && <Naboer former={former} onTaMed={taMed} onAntall={setAntallNaboer} />}
        <GeoJsonLag id="steder" data={stedGeo} lag={ruteStedLag("steder")} />
        <Flate
          penn={penn && !holder && !hjorner}
          plass={valgtPlass}
          nett={nett}
          steder={stedpunkter}
          stedkart={stedkart}
          nummer={nummer}
          nesteNr={nesteNr}
          onStart={() => (setHarTegnet(true), valgtPlass || setValgt(null), setSisteStrek(null), setListeApen(false))}
          onStrek={(alle) => {
            bruk(alle, 0, h.na, etter, ++strekNr.current);
            if (alle[0]?.slag === "form" && !alle[0].bort) setLaert((l) => ({ ...l, med: true }));
          }}
          ramme={
            deling && {
              tekst: (ring) => `${antallTekst(innenfor(ring))} flyttes`,
              ferdig: (ring) => {
                const nye = innenfor(ring).map((s) => s.key);
                setDeling((d) => d && { ...d, keys: new Set([...d.keys, ...nye]) });
              },
            }
          }
          onSted={(id) => deling ? synlige.some((s) => s.key === id) && veksle(id) : (stedkart.has(id) ? trykkSted(id) : velgSteg(id))}
          onVei={(key, p) => {
            if (deling) return veksle(key);
            const s = synlige.find((x) => x.key === key);
            // I et felt med mange veier tar et trykk ut den man treffer.
            if (key !== valgt || s?.type !== "vei" || s.geometry.type !== "MultiLineString") return velgSteg(key);
            const linjer = s.geometry.coordinates;
            const treff = linjer.reduce((b, l, n) => (tilLinje(l, p) < tilLinje(linjer[b], p) ? n : b), 0);
            if (linjer.length === 1) return taUt(key);
            endreSteg((l) => l.map((x) => (x.key === key ? { ...s, geometry: { type: "MultiLineString", coordinates: linjer.filter((_, n) => n !== treff) } } : x)));
          }}
          onHjorne={hjorner && nyttHjorne}
          oyVed={(p) => !!oyVed(p)}
          onOy={(p) => valgtPlass && settForm(valgtPlass.key, geometriAvFormer(utenDel(former, oyVed(p)!)))}
          velgBiter={!hjorner && !deling && !flyttPunkter}
          onBit={trykkBit}
          onFlate={nyFlate}
          onNyVei={leggTilVei}
          onTomt={(p) => {
            setListeApen(false);
            if (valgtSteg || sisteStrek) return setValgt(null), setSisteStrek(null);
            const s = nyttSted({ type: "Point", coordinates: p });
            leggTil([s]);
            setValgt(s.key);
            navngi(s);
          }}
        />
        <Lupe />
        {valgtSteg?.type === "vei" && valgtSteg.deler.length > 0 && (
          <Veihandtak key={valgtSteg.key} steg={valgtSteg} veier={nett.bil} onEndre={(v, samle) => endreSteg((s) => s.map((x) => (x.key === v.key ? v : x)), samle)} />
        )}
        {valgtPlass && visPunkter && !hjorner && (
          <Punktredigering
            ringer={former.flat()}
            lukket
            glissent
            fest={festTil}
            onVelg={() => dragNr.current++}
            onEndre={(r) => {
              const deler = alleDeler(former);
              const i = r.findIndex((ring, j) => ring !== former[deler[j].form][deler[j].ring]);
              if (i >= 0) settForm(valgtPlass.key, geometriAvFormer(byttRing(former, deler[i], r[i])), `form${dragNr.current}`);
            }}
          />
        )}
        <GeoJsonLag id="hjorner" data={merketGeo} lag={tegneLag()} />
        {hjorner && hjorner.p.length > 0 && (
          <Punktredigering ringer={[hjorner.p]} lukket={hjorner.p.length > 2} fest={festTil} onEndre={([p]) => setHjorner({ ...hjorner, p })} />
        )}
        {synlige.map((s) => {
          const n = nummer.get(s.key);
          const p = n ? ender(s, punktFor)?.[0] : null;
          if (!p) return null;
          const flyttes = s.type === "nytt" && s.geometry.type === "Point" && s.key === valgt;
          return (
            <Markor
              key={s.key}
              lon={p[0]}
              lat={p[1]}
              onKlikk={() => (deling ? veksle(s.key) : velgSteg(s.key))}
              onFlytt={flyttes ? (lon, lat) => endreSteg((l) => l.map((x) => (x.key === s.key && x.type === "nytt" ? { ...x, geometry: { type: "Point", coordinates: [lon, lat] } } : x))) : undefined}
            >
              <Nummer valgt={deling ? deling.keys.has(s.key) : s.key === valgt} drabar={flyttes}>{n}</Nummer>
            </Markor>
          );
        })}
      </Kart>

      <div style={{ "--topp": `${ARK_TOPP + 12}px` } as React.CSSProperties} className="pointer-events-none absolute inset-x-3 bottom-(--topp) z-10 flex flex-col items-center gap-2 lg:bottom-3 lg:left-96">
        {synlige.length === 0 && penn && !harTegnet && <Eksempler />}
        {sisteStrek && sisteStrek.alle.length > 1 && (
          <div className="gli-opp pointer-events-auto flex max-w-full gap-1 overflow-x-auto rounded-card border border-line bg-bg p-1" role="radiogroup" aria-label="Hva mente du?">
            {sisteStrek.alle.map((t, n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={n === sisteStrek.valgt}
                onClick={() => n !== sisteStrek.valgt && bruk(sisteStrek.alle, n, sisteStrek.for_, sisteStrek.etter, sisteStrek.nr)}
                className={"tall h-12 shrink-0 rounded-control px-4 text-sm whitespace-nowrap " + (n === sisteStrek.valgt ? "bg-raised font-semibold" : "font-medium text-muted hover:bg-raised")}
              >
                {t.slag === "steder" ? navnPa(t) : t.slag === "form" ? t.navn : flereForst[t.slag]}
              </button>
            ))}
          </div>
        )}
        {storSkjerm && valgtPlass && !hjorner && !flyttPunkter && antallNaboer > 0 && !(laert.med && laert.bort) && (
          <p key={laert.med ? "bort" : "med"} className="gli-opp pointer-events-auto rounded-full bg-text px-4 py-2 text-sm font-medium text-bg" aria-live="polite">
            {laert.med ? "Trykk på noe blått for å ta det bort" : "Trykk på + eller dra ut over det som skal med"}
          </p>
        )}
        {hjorner && (
          <section aria-label="Sett hjørnene" className="gli-opp pointer-events-auto flex w-full max-w-md flex-wrap items-center gap-2 rounded-card border border-line bg-bg p-2 pl-4">
            <p className="tall min-w-0 flex-1 basis-40 text-sm font-medium" aria-live="polite">
              {hjorner.p.length < 3 ? "Trykk på hjørnene rundt plassen. De fester seg til kantene i kartet." : `Ny plass · ${visAreal(arealM2(hjorner.p))}`}
            </p>
            <TextButton onClick={() => setHjorner(null)}>Avbryt</TextButton>
            <PrimaryButton type="button" className="w-auto!" onClick={ferdigHjorner} disabled={hjorner.p.length < 3}>
              Ferdig
            </PrimaryButton>
          </section>
        )}
        {deling && (
          <section aria-label="Del ruta i to" className="gli-opp pointer-events-auto w-full max-w-md space-y-2 rounded-card border border-line bg-bg p-2">
            <p className="tall px-2 pt-1 text-sm font-medium" aria-live="polite">
              {deling.keys.size === 0
                ? "Tegn rundt det som skal over i en ny rute, eller trykk på det."
                : kanDele || !deling.navn.trim()
                  ? `${antallTekst(synlige.filter((s) => deling.keys.has(s.key)))} flyttes. Resten blir i ${navn.trim() || "denne ruta"}.`
                  : "Alt er valgt. Noe må bli igjen."}
            </p>
            <ErrorText>{lagre.error?.message}</ErrorText>
            <div className="flex flex-wrap items-center gap-2">
              <input
                aria-label="Navn på den nye ruta"
                value={deling.navn}
                onChange={(e) => setDeling({ ...deling, navn: e.target.value })}
                className="h-14 min-w-0 flex-1 rounded-control bg-surface max-lg:basis-full px-3 font-medium outline-none focus:ring-2 focus:ring-text"
              />
              <TextButton onClick={() => setDeling(null)}>Avbryt</TextButton>
              <PrimaryButton type="button" className="w-auto!" disabled={!kanDele || lagreKnapp} onClick={() => lagre.mutate({ slag: "del", keys: deling.keys, navn: deling.navn })}>
                {lagre.isPending ? "Deler …" : "Del ruta"}
              </PrimaryButton>
            </div>
          </section>
        )}
        {!storSkjerm && valgtkort}
        {etter && !valgtSteg && (
          <div className="gli-opp pointer-events-auto flex items-center gap-1 rounded-control border border-line bg-bg py-1 pr-1 pl-4 text-sm font-medium">
            Neste blir nummer {nesteNr}
            <TextButton className="text-sm" onClick={() => setEtter(null)}>Legg bakerst</TextButton>
          </div>
        )}
        <div role="toolbar" aria-label="Tegning" className={"pointer-events-auto flex items-center gap-1 rounded-card border border-line bg-bg p-1.5 " + (deling ? "hidden" : valgtSteg ? "max-lg:hidden" : "")}>
          <IkonKnapp navn="angre" etikett="Angre" tast="Ctrl+Z" onClick={angre} disabled={!h.kanAngre && !hjorner} />
          <IkonKnapp navn="gjenta" etikett="Gjør om igjen" tast="Ctrl+Y" onClick={gjenta} disabled={!h.kanGjenta} />
          <span className="mx-1 h-8 w-px bg-line" />
          <Modus navn="penn" paa={penn && !holder} onClick={() => setPenn(true)} tittel="Dra for å tegne (T)">Tegn</Modus>
          <Modus navn="hand" paa={!penn || holder} onClick={() => setPenn(false)} tittel="Dra for å flytte kartet (hold mellomrom)">Flytt kart</Modus>
        </div>
      </div>

      <div className="contents lg:pointer-events-none lg:absolute lg:inset-y-3 lg:left-3 lg:z-20 lg:flex lg:w-88 lg:flex-col lg:gap-2">
        <Ark
          apen={listeApen}
          onApen={setListeApen}
          topp={
            <div className="flex items-center gap-1 pr-3 pl-1 max-lg:h-16 lg:pt-2">
              <Link to="/ruter" search={rute ? { rute: rute.id } : {}} aria-label="Tilbake til ruter" className="grid size-12 shrink-0 place-items-center rounded-control text-muted hover:bg-raised">
                <Ikon navn="forrige" />
              </Link>
              <div className="min-w-0 flex-1">
                <input
                  aria-label="Navn på ruta"
                  value={navn}
                  onChange={(e) => h.endre((p) => ({ ...p, navn: e.target.value }), "navn")}
                  onFocus={(e) => !rute && e.target.select()}
                  placeholder="Navn på ruta"
                  className="h-9 w-full rounded-control bg-transparent px-2 text-lg font-semibold tracking-tight outline-none hover:bg-surface focus:bg-surface"
                />
                <p className="tall truncate px-2 text-sm text-muted">{sum.join(" · ")}</p>
              </div>
              <PrimaryButton type="button" className={"h-12! w-auto! shrink-0 lg:hidden " + (deling ? "hidden" : "")} onClick={lagreRuta} disabled={lagreKnapp}>
                {lagre.isPending ? "Lagrer …" : "Lagre"}
              </PrimaryButton>
            </div>
          }
        >
          {lagre.error && !deling && <div className="px-4 pt-2"><ErrorText>{lagre.error.message}</ErrorText></div>}
          <div className={"px-3 pt-3 pb-2 " + (mer || deling ? "hidden" : "")}>
            <Sok
              steder={kandidater}
              onSted={trykkSted}
              onAdresse={nyAdresse}
              onStedsnavn={(t) => (setListeApen(false), setFokus({ nokkel: `navn${Date.now()}`, avgrens: [[t.lon - 0.01, t.lat - 0.005], [t.lon + 0.01, t.lat + 0.005]] }))}
              onFokus={() => setListeApen(true)}
            />
          </div>
          <div data-rull className={"min-h-24 flex-1 overflow-y-auto px-2 pb-2 " + (mer || deling ? "pt-2" : "")}>
            {mer ? (
              <MerOmRuta
                rute={rute}
                andre={ruter.filter((r) => !r.archived && r.id !== rute?.id && !slatt.some((x) => x.id === r.id))}
                sjaforer={sjaforer}
                maskiner={maskinValg}
                maskin={maskin}
                onMaskin={setMaskin}
                kanDele={synlige.length > 1}
                onDel={begynnDeling}
                kopitekst={endret ? "Lagre og kopier ruta" : "Kopier ruta"}
                onKopier={lagreKnapp ? null : () => lagre.mutate({ slag: "kopi" })}
                onSlaSammen={leggInn}
              />
            ) : (
            <>
            <Stegliste
              merket={deling?.keys ?? null}
              steg={synlige}
              stedkart={stedkart}
              nummer={nummer}
              valgt={valgt}
              etter={etter}
              onVelg={(s) => {
                if (deling) return veksle(s.key);
                setSisteStrek(null);
                setListeApen(false);
                if (valgt === s.key) return setValgt(null);
                setValgt(s.key);
                visSteg(s);
              }}
              onRekkefolge={(l) => endreSteg(() => l)}
              onEtter={(k) => (setEtter(k), setValgt(null), setListeApen(false))}
            />
            {nummer.size >= 3 && !deling && (
              <TextButton onClick={kortest} title="Starter på nummer 1 og tar nærmeste sted hele veien">
                Finn korteste rekkefølge
              </TextButton>
            )}
            </>
            )}
          </div>
          <div className={"space-y-3 border-t border-line p-3 " + (deling ? "hidden" : "")}>
            {slatt.map((x) => (
              <div key={x.id} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 text-sm font-medium">Slett {x.navn} når ruta lagres</span>
                <Switch
                  label={`Slett ${x.navn} når ruta lagres`}
                  checked={x.slett}
                  onChange={(slett) => h.endre((p) => ({ ...p, slatt: p.slatt.map((y) => (y.id === x.id ? { ...y, slett } : y)) }))}
                />
              </div>
            ))}
            <Velger etikett="Fast sjåfør" plassholder="Søk person" valg={sjaforer} verdi={sjafor} onVelg={setSjafor} tomValg="Ingen fast sjåfør" />
            <TilgangVarsel steder={synlige.flatMap((s) => (s.type === "sted" ? [s.key] : []))} id={sjafor} navn={sjaforer.find((s) => s.id === sjafor)?.navn} />
            <div className="flex gap-2">
              <SecondaryButton className="h-14 shrink-0" aria-expanded={mer} onClick={() => setMer(!mer)}>
                {mer ? "Vis ruta" : "Mer"}
              </SecondaryButton>
              <PrimaryButton type="button" className="max-lg:hidden" onClick={lagreRuta} disabled={lagreKnapp}>
                {lagre.isPending ? "Lagrer …" : "Lagre ruta"}
              </PrimaryButton>
            </div>
          </div>
        </Ark>
        {storSkjerm && valgtkort}
      </div>
    </div>
  );
}

/** «3 steder og 1 vei» */
function antallTekst(l: Steg[]) {
  const v = l.filter((s) => s.type === "vei").length;
  const n = l.length - v;
  return [(n > 0 || !v) && `${n} ${n === 1 ? "sted" : "steder"}`, v > 0 && `${v} ${v === 1 ? "vei" : "veier"}`].filter(Boolean).join(" og ");
}

const tilLinje = (l: Position[], p: Position) => Math.min(...l.map((q) => avstandM(q, p)), ...l.slice(1).map((q, i) => avstandM([(q[0] + l[i][0]) / 2, (q[1] + l[i][1]) / 2], p)));

/** Pennen, og hva et trykk i kartet betyr: et sted, en vei på ruta, en ny vei, eller et tomt punkt. */
function Flate({ penn, stedkart, nummer, onHjorne, oyVed, onOy, onSted, onVei, onNyVei, ...rest }: {
  penn: boolean;
  nett: ReturnType<typeof useVeinett>;
  steder: Stedpunkt[];
  stedkart: ReadonlyMap<string, Sted>;
  nummer: ReadonlyMap<string, number>;
  nesteNr: number;
  plass: { key: string; geometry: Geometry } | null;
  ramme: React.ComponentProps<typeof Penn>["ramme"];
  /** Setter man hjørnene selv, er hvert trykk et hjørne. */
  onHjorne: ((p: Position) => void) | null;
  /** Ligger punktet på en øy i plassen som er valgt? */
  oyVed: (p: Position) => boolean;
  onOy: (p: Position) => void;
  onFlate: (p: Position, form: Form) => void;
  velgBiter: boolean;
  onBit: (p: Position, valg: Bitvalg) => void;
  onStart: () => void;
  onStrek: (alle: Tolkning[]) => void;
  onSted: (id: string) => void;
  onVei: (key: string, p: Position) => void;
  onNyVei: (linje: Position[]) => void;
  onTomt: (p: Position) => void;
}) {
  const kart = useKart();
  const under = (lag: string[], x: number, y: number, r: number): string | null => {
    const finnes = lag.filter((l) => kart?.getLayer(l));
    if (!kart || !finnes.length) return null;
    const treff = kart.queryRenderedFeatures([[x - r, y - r], [x + r, y + r]], { layers: finnes });
    // Et punkt inne på en plass går foran plassen.
    const id = (treff.find((t) => t.layer.id.endsWith("-punkt")) ?? treff[0])?.properties.id;
    return typeof id === "string" ? id : null;
  };
  const sted = (x: number, y: number, r: number) => under(klikkbareStedLag("steder"), x, y, r);
  const vei = (x: number, y: number, r: number) => under(["veiroder-jobb", "veiroder-transport"], x, y, r);
  return (
    <Penn
      {...rest}
      aktiv={penn}
      naerSted={(x, y) => {
        if (onHjorne) return { tekst: "Nytt hjørne" };
        const q = kart?.unproject([x, y]);
        if (q && oyVed([q.lng, q.lat])) return { tekst: "Ta med øya" };
        const id = sted(x, y, 7);
        if (id && rest.ramme) return nummer.has(id) ? { tekst: `Flytt ${stedkart.get(id)?.name ?? "stedet"}` } : null;
        const nr = id && nummer.get(id);
        if (id) return { svak: id === rest.plass?.key, tekst: nr ? `${stedkart.get(id)?.name ?? "Nytt"} · nr. ${nr}` : `${stedkart.get(id)?.name} · blir nr. ${rest.nesteNr}` };
        return vei(x, y, 5) ? { tekst: rest.ramme ? "Flytt veien" : "Endre veien", svak: rest.plass !== null } : null;
      }}
      onTrykk={(p, x, y, finger) => {
        const r = finger ? 14 : 7;
        if (onHjorne) return onHjorne(p), true;
        if (oyVed(p)) return onOy(p), true;
        const s = sted(x, y, r);
        if (s) return onSted(s), true;
        const v = vei(x, y, r);
        if (v) return onVei(v, p), true;
        if (rest.ramme) return true;
        const ny = kart && veiVed(kart, rest.nett, p, finger);
        if (ny) onNyVei(ny);
        return !!ny;
      }}
    />
  );
}

const INNTEGNING_MS = 450;
type Kjoregeo = { type: "FeatureCollection"; features: { type: "Feature"; properties: { luft: boolean }; geometry: { type: "LineString"; coordinates: Position[] } }[] };

/** Nye strekk i kjøreveien tegnes inn fra start til slutt, i stedet for å dukke opp. */
function useInntegning(geo: Kjoregeo): Kjoregeo {
  const [vist, setVist] = useState(geo);
  const kjent = useRef<Set<string> | null>(null);
  useEffect(() => {
    const id = (f: Kjoregeo["features"][number]) => `${f.geometry.coordinates[0]}|${f.geometry.coordinates.at(-1)}|${f.properties.luft}`;
    const forrige = kjent.current;
    kjent.current = new Set(geo.features.map(id));
    const nye = new Set(forrige ? geo.features.filter((f) => !forrige.has(id(f))) : []);
    // Mange på en gang er ruta som åpnes eller sorteres. Da er det roligere uten bevegelse.
    if (!nye.size || nye.size > 12 || roligBevegelse()) return setVist(geo);
    const start = performance.now();
    let bilde = 0;
    const steg = (na: number) => {
      const t = Math.max(0, Math.min(1, (na - start) / INNTEGNING_MS));
      const k = 1 - (1 - t) ** 3;
      setVist(
        t >= 1 ? geo : { ...geo, features: geo.features.map((f) => (nye.has(f) ? { ...f, geometry: { ...f.geometry, coordinates: forsteDel(f.geometry.coordinates, k) } } : f)) },
      );
      if (t < 1) bilde = requestAnimationFrame(steg);
    };
    bilde = requestAnimationFrame(steg);
    return () => cancelAnimationFrame(bilde);
  }, [geo]);
  return vist;
}

function forsteDel(l: Position[], andel: number): Position[] {
  let igjen = lengdeM(l) * andel;
  for (let i = 1; i < l.length; i++) {
    const m = avstandM(l[i - 1], l[i]);
    if (m >= igjen) {
      const t = m ? igjen / m : 0;
      return [...l.slice(0, i), [l[i - 1][0] + (l[i][0] - l[i - 1][0]) * t, l[i - 1][1] + (l[i][1] - l[i - 1][1]) * t]];
    }
    igjen -= m;
  }
  return l;
}

function Nummer({ valgt = false, drabar = false, children }: { valgt?: boolean; drabar?: boolean; children: ReactNode }) {
  return (
    <span
      data-handtak={drabar || undefined}
      className={
        "sprett tall grid place-items-center rounded-full border-2 border-bg font-semibold " +
        (valgt ? "size-10 bg-text text-bg" : "size-7 bg-action text-sm text-on-action")
      }
    >
      {children}
    </span>
  );
}

function Modus({ navn, paa, tittel, onClick, children }: { navn: IkonNavn; paa: boolean; tittel: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={paa}
      title={tittel}
      onClick={onClick}
      className={"flex h-12 items-center gap-2 rounded-control px-4 font-medium whitespace-nowrap " + (paa ? "bg-text text-bg" : "text-text hover:bg-raised")}
    >
      <Ikon navn={navn} />
      {children}
    </button>
  );
}

function IkonKnapp({ navn, etikett, tast, ...rest }: { navn: IkonNavn; etikett: string; tast: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" aria-label={etikett} title={`${etikett} (${tast})`} {...rest} className={"grid size-12 shrink-0 place-items-center rounded-control hover:bg-raised disabled:opacity-30 " + (rest.className ?? "")}>
      <Ikon navn={navn} />
    </button>
  );
}
