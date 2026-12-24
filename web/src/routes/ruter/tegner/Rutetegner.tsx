// Den nye rutetegneren: kartet er arbeidsflaten, og ruta bygges ved å trykke i det. Tre verktøy: steder, vei og område.
// Alt som bygges ligger i én plan (plan.ts) med angre og gjenta, og lagres samlet.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import type { Geometry, LineString, Position } from "geojson";
import type { LngLatBoundsLike } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Ikon, type IkonNavn } from "../../../ikoner";
import { adresseVed } from "../../../kart/Adressesok";
import { avgrensning, GeoJsonLag, Kart, useKartKlikk } from "../../../kart/Kart";
import { kjorestrekLag, ruteStedLag, veirodeLag } from "../../../kart/lag";
import { Markor } from "../../../kart/Markor";
import { Punktredigering } from "../../../kart/Punktredigering";
import { medlemmerQuery } from "../../../lib/brukere";
import { kunderQuery, lagreRute, lagreSted, leggIListe, ruterQuery, snapp, stederQuery, veierIOmrade } from "../../../lib/drift";
import { avstandM, lengdeM, midtpunkt, punktIRing, visMeter } from "../../../lib/geo";
import { visMelding } from "../../../lib/melding";
import { foreslaRekkefolge } from "../../../lib/rekkefolge";
import { stedPunkt } from "../../../lib/rute";
import { visMinutter } from "../../../lib/tekst";
import type { Rute, Sted } from "../../../lib/typer";
import { useUlagret } from "../../../lib/ulagret";
import { nyId } from "../../../lib/uuid";
import { ruteTegnerRoute } from "../../../router";
import { ErrorText, Laster, PrimaryButton, TextButton } from "../../../ui";
import { Velger } from "../../../Velger";
import { stedGeometri } from "../../steder/felles";
import { useKjorevei } from "../kjorevei";
import { TilgangVarsel } from "../Tilgang";
import { Kartflate, Veihandtak, type Verktoy } from "./Kartflate";
import { NyttSkjema, type Utkast } from "./NyttSkjema";
import {
  ender, planFra, sammen, settInn, strekk, useHistorie, veiMeter, veisteg,
  type Anker, type Nyttsteg, type Plan, type Steg, type Veislag, type Veisteg,
} from "./plan";
import { Stegliste } from "./Stegliste";
import { useVeinett } from "./useVeinett";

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

const VERKTOY: { id: Verktoy; navn: string; ikon: IkonNavn }[] = [
  { id: "sted", navn: "Steder", ikon: "punkt" },
  { id: "vei", navn: "Vei", ikon: "vei" },
  { id: "omrade", navn: "Område", ikon: "omrade" },
];

/** Veier funnet i en ramme. De som er tatt ut, blir ikke med. */
interface Felt {
  veier: { geometry: LineString; meter: number }[];
  uten: ReadonlySet<number>;
}

function Tegner({ rute, ruter, steder }: { rute: Rute | null; ruter: Rute[]; steder: Sted[] }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const h = useHistorie<Plan>(() => planFra(rute, `Rute ${ruter.length + 1}`));
  const { navn, steg } = h.na;
  const [start] = useState(h.na);
  const [sjafor, setSjafor] = useState(rute?.assignment.user_id ?? "");
  const ulagret = useUlagret(h.na !== start || sjafor !== (rute?.assignment.user_id ?? ""));

  const [verktoy, setVerktoy] = useState<Verktoy>("sted");
  const [slag, setSlag] = useState<Veislag>("jobb");
  const [fortau, setFortau] = useState(false);
  const [ramme, setRamme] = useState(false);
  const [strek, setStrek] = useState<Anker[]>([]);
  const [hjorner, setHjorner] = useState<Position[]>([]);
  const [utkast, setUtkast] = useState<Utkast | null>(null);
  const [felt, setFelt] = useState<Felt | null>(null);
  const [valgt, setValgt] = useState<string | null>(null);
  // Neste sted, vei eller område settes inn etter dette steget. Null er bakerst.
  const [etter, setEtter] = useState<string | null>(null);
  // På telefon er lista brettet sammen, så kartet får plassen.
  const [listeApen, setListeApen] = useState(false);
  const [fokus, setFokus] = useState<{ nokkel: string; avgrens: LngLatBoundsLike } | null>(null);

  const nett = useVeinett();
  const veier = fortau ? nett.alle : nett.bil;

  const kunder = useQuery(kunderQuery);
  const medlemmer = useQuery(medlemmerQuery);
  const sjaforer = useMemo(
    () => (medlemmer.data ?? []).filter((m) => m.role !== "kunde").map((m) => ({ id: m.id, navn: m.name, detalj: m.email })),
    [medlemmer.data],
  );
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

  const endreSteg = (fn: (s: Steg[]) => Steg[], samle?: string) => h.endre((p) => ({ ...p, steg: fn(p.steg) }), samle);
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

  const tegner = strek.length > 0 || hjorner.length > 0;
  function nullstill() {
    setStrek([]);
    setHjorner([]);
    setUtkast(null);
    setFelt(null);
  }
  function velgVerktoy(v: Verktoy) {
    nullstill();
    setRamme(false);
    setVerktoy(v);
    setValgt(null);
  }

  // --- Vei ---
  const deler = useMemo(() => strek.slice(1).map((a, i) => strekk(veier, strek[i], a)), [strek, veier, nett.versjon]);
  const venterPaVei = strek.length > 1 && !nett.klar(strek.map((a) => a.p)) && nett.henter;
  function ferdigVei() {
    if (strek.length < 2) return;
    const v = veisteg(slag, strek, deler.map((d) => d.linje));
    leggTil([v]);
    setStrek([]);
    // Veien får navn etter adressen midt på, hvis ingen har skrevet noe i mellomtiden.
    void adresseVed(midtpunkt(v.geometry)!).then((a) => {
      if (a?.vei) h.rett((p) => ({ ...p, steg: p.steg.map((s) => (s.key === v.key && s.type === "vei" && !s.navn ? { ...s, navn: a.vei } : s)) }));
    });
    // Strekk uten veinett i nettleseren (for langt, eller NVDB er nede) kan kjøreveien på serveren kjenne.
    deler.forEach((d, i) => {
      if (d.fulgte || !strek[i].m || !strek[i + 1].m || !(nett.feil || avstandM(strek[i].p, strek[i + 1].p) > 500)) return;
      void snapp(strek[i].p, strek[i + 1].p).catch(() => null).then((l) => {
        if (!l) return;
        h.rett((p) => ({
          ...p,
          steg: p.steg.map((s) => {
            if (s.key !== v.key || s.type !== "vei" || s.deler[i] !== d.linje) return s;
            const nye = s.deler.map((x, j) => (j === i ? l : x));
            return { ...s, deler: nye, geometry: { type: "LineString", coordinates: sammen(nye) } };
          }),
        }));
      });
    });
  }

  const finnVeier = useMutation({
    mutationFn: (ring: Position[]) => veierIOmrade(ring),
    onSuccess: (r) => {
      const funnet = r.roads
        .filter((v) => fortau || !/fortau|gang|gågate|sykkel|trapp|ferje/i.test(v.kind ?? ""))
        .map((v) => ({ geometry: v.geometry as unknown as LineString, meter: v.length_m }));
      if (!funnet.length) return visMelding("Fant ingen veier i rammen");
      setFelt({ veier: funnet, uten: new Set() });
      setRamme(false);
    },
    onError: (e) => visMelding(e.message),
  });
  const medIFelt = felt?.veier.filter((_, i) => !felt.uten.has(i)) ?? [];
  function ferdigFelt() {
    leggTil([
      { type: "vei", key: nyId(), slag, navn: "", geometry: { type: "MultiLineString", coordinates: medIFelt.map((v) => v.geometry.coordinates) }, anker: [], deler: [] },
    ]);
    setFelt(null);
  }

  // --- Steder og områder ---
  function trykkSted(id: string) {
    if (nummer.has(id)) return setValgt((v) => (v === id ? null : id));
    leggTil([{ type: "sted", key: id }]);
  }
  function nyttUtkast(geometry: Geometry) {
    setValgt(null);
    setUtkast({ key: nyId(), geometry });
  }
  function ferdigOmrade() {
    if (hjorner.length < 3) return;
    nyttUtkast({ type: "Polygon", coordinates: [[...hjorner, hjorner[0]]] });
  }
  function lagUtkast(n: Omit<Nyttsteg, "type" | "key" | "geometry">) {
    if (!utkast) return;
    const geometry: Geometry = utkast.geometry.type === "Polygon" ? { type: "Polygon", coordinates: [[...hjorner, hjorner[0]]] } : utkast.geometry;
    leggTil([{ type: "nytt", key: utkast.key, geometry, ...n }]);
    setHjorner([]);
    setUtkast(null);
  }

  function iRamme(ring: Position[]) {
    if (verktoy === "vei") return finnVeier.mutate(ring);
    const funnet = steder.filter((s) => {
      const p = stedPunkt(s);
      return p && !nummer.has(s.id) && punktIRing(ring, p);
    });
    setRamme(false);
    if (!funnet.length) return visMelding("Ingen nye steder i rammen");
    // Tar det nærmeste først, fra der ruta er kommet til.
    const punkter = funnet.map((s) => stedPunkt(s));
    const rekke = fra ? foreslaRekkefolge([fra, ...punkter]).flatMap((i) => (i ? [i - 1] : [])) : foreslaRekkefolge(punkter);
    leggTil(rekke.map((i) => ({ type: "sted", key: funnet[i].id })));
    visMelding(`La til ${funnet.length} ${funnet.length === 1 ? "sted" : "steder"}`);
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
  const feltGeo = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: (felt?.veier ?? []).map((v, i) => ({ type: "Feature" as const, properties: { kind: felt!.uten.has(i) ? "transport" : "jobb", i }, geometry: v.geometry })),
    }),
    [felt],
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
  const lagre = useMutation({
    meta: { melding: "Ruta er lagret" },
    mutationFn: async () => {
      let alle = synlige;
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
      }
      const site_ids = alle.flatMap((s) => (s.type === "sted" ? [s.key] : []));
      const v = alle.filter((s): s is Veisteg => s.type === "vei");
      return lagreRute(rute?.id ?? null, {
        name: navn.trim(),
        site_ids,
        roads: v.map((s) => ({ kind: s.slag, name: s.navn.trim() || null, geometry: s.geometry })),
        steps: alle.map((s) => (s.type === "vei" ? { kind: "vei" as const, index: v.indexOf(s) } : { kind: "sted" as const, index: site_ids.indexOf(s.key) })),
        assignment: { user_id: sjafor || null, equipment_id: rute?.assignment.equipment_id ?? null },
        archived: false,
      });
    },
    onSuccess: (lagret) => {
      leggIListe(qc, "ruter", lagret);
      void qc.invalidateQueries({ queryKey: ["steder"] });
      ulagret.slipp();
      void navigate({ to: "/ruter", search: { rute: lagret.id } });
    },
  });

  // --- Taster ---
  const angre = () => {
    if (utkast) setUtkast(null);
    else if (strek.length) setStrek(strek.slice(0, -1));
    else if (hjorner.length) setHjorner(hjorner.slice(0, -1));
    else if (felt) setFelt(null);
    else {
      setValgt(null);
      h.angre();
    }
  };
  const ferdig = () => (felt ? medIFelt.length && ferdigFelt() : verktoy === "vei" ? !venterPaVei && ferdigVei() : ferdigOmrade());
  const tast = useRef<(e: KeyboardEvent) => void>(() => {});
  tast.current = (e) => {
    if (e.defaultPrevented) return;
    const mal = e.target as HTMLElement | null;
    if (mal?.closest("input, textarea, select, [role=listbox], dialog, [role=alertdialog]")) return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (k === "z" && !e.shiftKey) angre();
      else if ((k === "z" || k === "y") && !tegner && !utkast) h.gjenta();
      else return;
    } else if (["1", "2", "3"].includes(k)) velgVerktoy(VERKTOY[Number(k) - 1].id);
    else if (k === "escape") {
      if (ramme) setRamme(false);
      else if (tegner || utkast || felt) nullstill();
      else if (valgt) setValgt(null);
      else if (etter) setEtter(null);
      else if (verktoy !== "sted") velgVerktoy("sted");
      else return;
    } else if (k === "enter" && !mal?.closest("button, a") && (tegner || felt)) ferdig();
    else if (k === "backspace" && tegner) angre();
    else if ((k === "delete" || k === "backspace") && valgt) taUt(valgt);
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const ved = (e: KeyboardEvent) => tast.current(e);
    window.addEventListener("keydown", ved);
    return () => window.removeEventListener("keydown", ved);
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

  const hjelp: ReactNode = ramme
    ? verktoy === "vei"
      ? finnVeier.isPending ? "Henter veiene …" : "Dra en ramme rundt veiene du vil ha med."
      : "Dra en ramme rundt stedene du vil ha med."
    : felt
      ? `${medIFelt.length} veier, ${visMeter(Math.round(medIFelt.reduce((n, v) => n + v.meter, 0)))}. Trykk på en vei for å ta den ut.`
      : verktoy === "sted"
        ? synlige.length === 0
          ? "Trykk på stedene i den rekkefølgen de skal kjøres."
          : "Trykk på neste sted, eller på et tomt punkt for å lage et nytt."
        : verktoy === "vei"
          ? strek.length === 0
            ? "Trykk der veien starter."
            : strek.length === 1
              ? "Trykk der veien slutter. Streken følger veien selv."
              : venterPaVei
                ? "Henter veiene …"
                : nett.feil && deler.some((d) => !d.fulgte)
                  ? "Veinettet svarer ikke, så streken går rett fram."
                  : "Trykk videre, eller på det siste punktet når du er ferdig."
          : hjorner.length === 0
            ? "Trykk på et hjørne av plassen."
            : hjorner.length < 3
              ? "Trykk på neste hjørne."
              : "Trykk på det første hjørnet for å lukke.";
  const kanFerdig = felt ? medIFelt.length > 0 : verktoy === "vei" ? strek.length >= 2 && !venterPaVei : hjorner.length >= 3;
  const opptatt = tegner || !!utkast || !!felt || ramme;
  const viserListe = listeApen && !opptatt;
  const gjem = viserListe ? "" : "max-lg:hidden";

  return (
    // Telefon: kartet ligger under alt og endrer aldri størrelse, ellers ville det flyttet seg mens man tegner.
    <div className="absolute inset-x-0 top-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] flex bg-bg md:bottom-0">
      {ulagret.dialog}
      <div className="relative min-h-0 min-w-0 flex-1 lg:order-2">
        <Kart
          className="h-full rounded-none! [&_canvas]:outline-none max-lg:[&_.maplibregl-ctrl-bottom-right]:bottom-18 max-lg:[&_.maplibregl-ctrl-group]:hidden"
          avgrens={omfang}
          zoomTil={fokus}
          dekket={() => ({ venstre: 0, bunn: 170 })}
          kartvalg="bottom-3 left-3 max-lg:hidden"
        >
          <GeoJsonLag id="kjorestrek" data={kjoreGeo} lag={kjorestrekLag("kjorestrek")} />
          <GeoJsonLag id="veiroder" data={veiGeo} lag={veirodeLag("veiroder")} />
          <GeoJsonLag id="steder" data={stedGeo} lag={ruteStedLag("steder")} />
          {felt && <GeoJsonLag id="felt" data={feltGeo} lag={veirodeLag("felt")} />}
          {felt && (
            <Feltvalg
              onVelg={(i) =>
                setFelt((x) => {
                  if (!x) return x;
                  const uten = new Set(x.uten);
                  if (!uten.delete(i)) uten.add(i);
                  return { ...x, uten };
                })
              }
            />
          )}
          <Kartflate
            verktoy={verktoy}
            ramme={ramme}
            stille={!!utkast || !!felt}
            nett={nett}
            veier={veier}
            strek={strek}
            setStrek={(s) => (setValgt(null), setStrek(s))}
            hjorner={hjorner}
            setHjorner={(x) => (setValgt(null), setHjorner(x))}
            fra={fra}
            sted={(id) => stedkart.get(id)}
            nummer={nummer}
            nesteNr={nesteNr}
            onSted={trykkSted}
            onTomt={(p) => (valgt ? setValgt(null) : nyttUtkast({ type: "Point", coordinates: p }))}
            onFerdig={ferdig}
            onRamme={iRamme}
          />
          {utkast?.geometry.type === "Polygon" && <Punktredigering ringer={[hjorner]} lukket onEndre={(r) => setHjorner(r[0])} />}
          {utkast?.geometry.type === "Point" && (
            <Markor
              lon={utkast.geometry.coordinates[0]}
              lat={utkast.geometry.coordinates[1]}
              onFlytt={(lon, lat) => setUtkast({ ...utkast, geometry: { type: "Point", coordinates: [lon, lat] } })}
            >
              <Nummer valgt>{nesteNr}</Nummer>
            </Markor>
          )}
          {valgtSteg?.type === "vei" && valgtSteg.deler.length > 0 && !opptatt && (
            <Veihandtak key={valgtSteg.key} steg={valgtSteg} veier={veier} onEndre={(v, samle) => endreSteg((s) => s.map((x) => (x.key === v.key ? v : x)), samle)} />
          )}
          {valgtSteg?.type === "nytt" && valgtSteg.geometry.type === "Polygon" && !opptatt && (
            <Punktredigering
              ringer={[valgtSteg.geometry.coordinates[0].slice(0, -1)]}
              lukket
              onEndre={([r]) =>
                endreSteg((s) => s.map((x) => (x.key === valgtSteg.key && x.type === "nytt" ? { ...x, geometry: { type: "Polygon", coordinates: [[...r, r[0]]] } } : x)), `form${valgtSteg.key}`)
              }
            />
          )}
          {synlige.map((s) => {
            const n = nummer.get(s.key);
            const p = n ? ender(s, punktFor)?.[0] : null;
            return p ? (
              <Markor key={s.key} lon={p[0]} lat={p[1]} onKlikk={verktoy === "sted" && !opptatt ? () => trykkSted(s.key) : undefined}>
                <Nummer valgt={s.key === valgt}>{n}</Nummer>
              </Markor>
            ) : null;
          })}
        </Kart>

        {utkast ? (
          <div className="absolute inset-x-3 bottom-3 z-30 flex justify-center">
            <NyttSkjema
              key={utkast.key}
              utkast={utkast}
              areal={utkast.geometry.type === "Polygon" ? hjorner : null}
              kunder={kundeValg}
              onLag={lagUtkast}
              onAvbryt={() => (setUtkast(null), setHjorner([]))}
            />
          </div>
        ) : (
          <div className="pointer-events-none absolute inset-x-3 bottom-24 z-20 flex flex-col items-center gap-2 lg:bottom-3">
            <div className="pointer-events-auto flex max-w-full items-center gap-1 rounded-control border border-line bg-bg py-1 pr-1 pl-4">
              <p aria-live="polite" className="tall py-2 text-sm font-medium">{hjelp}</p>
              {ramme || felt || tegner ? (
                <>
                  {tegner && (
                    <button type="button" onClick={angre} title="Angre siste punkt (Ctrl+Z)" aria-label="Angre siste punkt" className="grid size-12 shrink-0 place-items-center rounded-control hover:bg-raised">
                      <Ikon navn="angre" />
                    </button>
                  )}
                  <button type="button" onClick={() => (nullstill(), setRamme(false))} className="h-12 shrink-0 rounded-control px-3 text-sm font-medium hover:bg-raised">
                    Avbryt
                  </button>
                  {!ramme && (
                    <button type="button" onClick={ferdig} disabled={!kanFerdig} className="h-12 shrink-0 rounded-control bg-action px-5 text-sm font-semibold text-on-action disabled:opacity-40">
                      Ferdig
                    </button>
                  )}
                </>
              ) : (
                <span className="w-3 shrink-0" />
              )}
            </div>
            {verktoy === "vei" && !ramme && !felt && (
              <div className={"pointer-events-auto gap-1 rounded-control border border-line bg-bg p-1 " + (tegner ? "hidden lg:flex" : "flex")}>
                <Liten paa={slag === "jobb"} onClick={() => setSlag("jobb")}>Skal brøytes</Liten>
                <Liten paa={slag === "transport"} onClick={() => setSlag("transport")}>Bare kjøring</Liten>
                <Liten paa={fortau} onClick={() => setFortau(!fortau)}>Følg fortau</Liten>
              </div>
            )}
            <div role="toolbar" aria-label="Verktøy" className="pointer-events-auto flex gap-1 rounded-card border border-line bg-bg p-1.5">
              {VERKTOY.map((v, i) => (
                <button
                  key={v.id}
                  type="button"
                  aria-pressed={verktoy === v.id}
                  onClick={() => velgVerktoy(v.id)}
                  className={
                    "flex h-14 min-w-18 flex-col items-center justify-center gap-0.5 rounded-control px-2 text-xs font-medium sm:min-w-30 sm:px-3 sm:flex-row sm:gap-2 sm:text-base " +
                    (verktoy === v.id ? "bg-text text-bg" : "text-text hover:bg-raised")
                  }
                >
                  <Ikon navn={v.ikon} />
                  {v.navn}
                  <kbd className="hidden font-sans text-xs opacity-60 pointer-fine:xl:inline">{i + 1}</kbd>
                </button>
              ))}
              {/* Knappen holder plassen sin, så verktøyene står stille når man bytter. */}
                <button
                  type="button"
                  disabled={verktoy === "omrade"}
                  aria-pressed={ramme}
                  onClick={() => (nullstill(), setRamme(!ramme))}
                  title="Dra en ramme i kartet (Shift + dra)"
                  className={
                    "flex h-14 min-w-18 flex-col items-center justify-center gap-0.5 rounded-control px-3 text-xs font-medium sm:flex-row sm:gap-2 sm:text-base " +
                    (ramme ? "bg-text text-bg" : "text-text enabled:hover:bg-raised disabled:opacity-30")
                  }
                >
                  <Ikon navn="ramme" />
                  Ta flere
                </button>
            </div>
          </div>
        )}
      </div>

      <div
        className={
          "flex min-h-0 flex-col border-line bg-bg max-lg:absolute max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-20 max-lg:border-t lg:order-1 lg:w-96 lg:border-r 2xl:w-104 " +
          (viserListe ? "max-lg:h-[80%]" : "")
        }
      >
        <div className="flex items-center gap-1 px-2 max-lg:h-18 max-lg:shrink-0 lg:pt-4">
          <Link to="/ruter" search={rute ? { rute: rute.id } : {}} aria-label="Tilbake til ruter" className="grid size-12 shrink-0 place-items-center rounded-control text-muted hover:bg-raised">
            <Ikon navn="forrige" />
          </Link>
          <input
            aria-label="Navn på ruta"
            value={navn}
            onChange={(e) => h.endre((p) => ({ ...p, navn: e.target.value }), "navn")}
            onFocus={(e) => !rute && e.target.select()}
            placeholder="Navn på ruta"
            className="h-12 min-w-0 flex-1 rounded-control bg-transparent px-2 text-lg lg:text-xl font-semibold tracking-tight outline-none hover:bg-surface focus:bg-surface"
          />
          <IkonKnapp navn="angre" etikett="Angre" tast="Ctrl+Z" onClick={angre} disabled={!h.kanAngre && !tegner} />
          <IkonKnapp navn="gjenta" etikett="Gjør om igjen" tast="Ctrl+Y" onClick={h.gjenta} disabled={!h.kanGjenta || tegner} className="max-lg:hidden" />
          <button
            type="button"
            aria-expanded={viserListe}
            aria-label={viserListe ? "Vis kartet" : `Vis lista, ${synlige.length} på ruta`}
            onClick={() => setListeApen(!listeApen)}
            className="tall flex h-12 min-w-12 shrink-0 items-center justify-center gap-1 rounded-control px-2 font-semibold hover:bg-raised lg:hidden"
          >
            {synlige.length}
            <Ikon navn={viserListe ? "ned" : "opp"} />
          </button>
          <PrimaryButton type="button" className="w-auto! shrink-0 lg:hidden" onClick={() => lagre.mutate()} disabled={!navn.trim() || lagre.isPending || opptatt}>
            Lagre
          </PrimaryButton>
        </div>
        {lagre.error && <div className="px-4 pb-2 lg:hidden"><ErrorText>{lagre.error.message}</ErrorText></div>}
        <div className={"px-5 pt-1 pb-3 " + gjem}>
          <p className="tall text-sm text-muted">
            {[
              `${nummer.size} ${nummer.size === 1 ? "sted" : "steder"}`,
              jobbMeter > 0 && `${visMeter(Math.round(jobbMeter))} vei`,
              minutter > 0 && `ca. ${visMinutter(minutter)}`,
              kjoreMeter !== null && `${visMeter(Math.round(kjoreMeter))} kjøring`,
            ].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className={"min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-4 " + gjem}>
          <Velger etikett="Legg til sted" skjulEtikett plassholder="Søk sted eller kunde" valg={kandidater} verdi="" onVelg={(id) => id && trykkSted(id)} tomEtterValg />
          <Stegliste
            steg={synlige}
            stedkart={stedkart}
            nummer={nummer}
            kunder={kundeValg}
            valgt={valgt}
            etter={etter}
            onVelg={(s) => {
              if (valgt === s.key) return setValgt(null);
              if (tegner) return;
              setVerktoy("sted");
              setValgt(s.key);
              visSteg(s);
            }}
            onEndre={(ny, samle) => endreSteg((l) => l.map((x) => (x.key === ny.key ? ny : x)), samle)}
            onRekkefolge={(l) => endreSteg(() => l)}
            onTaUt={taUt}
            onEtter={(k) => (setEtter(k), setValgt(null), setListeApen(false))}
          />
          {nummer.size >= 3 && (
            <TextButton onClick={kortest} title="Starter på nummer 1 og tar nærmeste sted hele veien">
              Finn korteste rekkefølge
            </TextButton>
          )}
        </div>
        <div className={"space-y-3 border-t border-line p-4 " + gjem}>
          <div className="max-lg:hidden"><ErrorText>{lagre.error?.message}</ErrorText></div>
          <Velger etikett="Fast sjåfør" plassholder="Søk person" valg={sjaforer} verdi={sjafor} onVelg={setSjafor} tomValg="Ingen fast sjåfør" />
          <TilgangVarsel steder={synlige.flatMap((s) => (s.type === "sted" ? [s.key] : []))} id={sjafor} navn={sjaforer.find((s) => s.id === sjafor)?.navn} />
          <div className="flex gap-2">
            {rute && (
              <Link to="/ruter/$id" params={{ id: rute.id }} className="inline-flex h-14 shrink-0 items-center rounded-control border border-line px-4 font-medium hover:bg-raised">
                Mer
              </Link>
            )}
            <PrimaryButton type="button" className="max-lg:hidden" onClick={() => lagre.mutate()} disabled={!navn.trim() || lagre.isPending || opptatt}>
              {lagre.isPending ? "Lagrer …" : "Lagre ruta"}
            </PrimaryButton>
          </div>
        </div>
      </div>
    </div>
  );
}

function Feltvalg({ onVelg }: { onVelg: (i: number) => void }) {
  useKartKlikk(
    (e) => {
      const i = e.features?.[0]?.properties?.i;
      if (typeof i === "number") onVelg(i);
    },
    ["felt-jobb", "felt-transport"],
  );
  return null;
}

function Nummer({ valgt = false, children }: { valgt?: boolean; children: ReactNode }) {
  return (
    <span
      className={
        "tall grid place-items-center rounded-full border-2 border-bg font-semibold " +
        (valgt ? "size-10 bg-text text-bg" : "size-7 bg-action text-sm text-on-action")
      }
    >
      {children}
    </span>
  );
}

function Liten({ paa, onClick, children }: { paa: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={paa} onClick={onClick} className={"h-12 rounded-control px-3.5 text-sm " + (paa ? "bg-raised font-semibold" : "font-medium text-muted hover:bg-raised")}>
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
