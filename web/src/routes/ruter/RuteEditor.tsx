// Rute: navn og steder i kjørerekkefølge. Klikk på et sted i kartet for å legge det til eller ta det ut.
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useUlagret } from "../../lib/ulagret";
import { useAngre } from "../../lib/angre";
import { Ikon } from "../../ikoner";
import { avgrensning, GeoJsonLag, Kart, useKartKlikk } from "../../kart/Kart";
import { autoTransportLag, klikkbareStedLag, stedLag, tegneLag, veirodeLag } from "../../kart/lag";
import { useTegning } from "../../kart/tegning";
import { Markor } from "../../kart/Markor";
import { Punktredigering } from "../../kart/Punktredigering";
import { kunderQuery, lagreRute, snapp, lagreSted, leggIListe, ruterQuery, settNatt, slettNatt, stederQuery, veierIOmrade } from "../../lib/drift";
import type { Geometry } from "geojson";
import { arealM2, avstandM, lengdeM, midtpunkt, punktIRing, visMeter } from "../../lib/geo";
import { stedTypeNavn, visMinutter } from "../../lib/tekst";
import { useDraOmsortering } from "../../lib/dra";
import { flyttElement, foreslaRekkefolge, lengdeIRekkefolge } from "../../lib/rekkefolge";
import type { Rute, Sted } from "../../lib/typer";
import { ruteRoute } from "../../router";
import { RodeRapport } from "./RodeRapport";
import { Empty, ErrorText, Field, Laster, PrimaryButton, SecondaryButton } from "../../ui";
import type { Position } from "geojson";
import type { LngLatBoundsLike } from "maplibre-gl";
import { Velger } from "../../Velger";
import { nyId } from "../../lib/uuid";
import { medlemmerQuery } from "../../lib/brukere";
import { maskinerQuery } from "../../lib/maskiner";
import { stedGeometri, stederSomGeoJson } from "../steder/felles";

type VeiKind = "jobb" | "transport" | "omrade";
interface Vei {
  /** Fast nøkkel i skjemaet, siden veirodene får ny id ved hver lagring. */
  key: string;
  kind: VeiKind;
  name: string;
  geometry: Geometry;
}
const veiKindNavn: Record<VeiKind, string> = { jobb: "Jobb", transport: "Transport", omrade: "Område" };

export function RuteEditor() {
  const { id } = ruteRoute.useParams();
  const ruter = useQuery(ruterQuery);
  const steder = useQuery(stederQuery);
  const ny = id === "ny";
  const rute = ny ? null : ruter.data?.find((r) => r.id === id);
  // En ny rute får navn etter hvor mange som finnes, så den venter også på listen.
  if (!ruter.data || (!ny && !rute) || !steder.data) {
    const feil = ruter.error ?? steder.error;
    if (ruter.isPending || steder.isPending) return <Laster />;
    return <ErrorText>{feil?.message ?? "Fant ikke ruten."}</ErrorText>;
  }
  return <Skjema key={id} rute={rute ?? null} steder={steder.data.filter((s) => !s.archived)} />;
}

const nyNokkel = nyId;

/** Åpne ringer (uten gjentatt sluttpunkt) for et område, eller linjene for en vei, så punktene kan flyttes. */
function ringerAv(g: Geometry): Position[][] {
  if (g.type === "Polygon") return g.coordinates.map((r) => r.slice(0, -1));
  if (g.type === "LineString") return [g.coordinates];
  if (g.type === "MultiLineString") return g.coordinates;
  return [];
}
function geometriAv(g: Geometry, ringer: Position[][]): Geometry {
  if (g.type === "Polygon") return { type: "Polygon", coordinates: ringer.map((r) => [...r, r[0]]) };
  if (g.type === "LineString") return { type: "LineString", coordinates: ringer[0] };
  if (g.type === "MultiLineString") return { type: "MultiLineString", coordinates: ringer };
  return g;
}
function arealUtenOyer(g: Geometry): number {
  if (g.type !== "Polygon") return 0;
  const [ytre, ...oyer] = g.coordinates.map((r) => arealM2(r.slice(0, -1)));
  return Math.max(0, ytre - oyer.reduce((a, b) => a + b, 0));
}

function Skjema({ rute, steder }: { rute: Rute | null; steder: Sted[] }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // En ny rute får et navn med en gang, så den kan lagres uten å stoppe opp. Navnet markeres ved fokus.
  const [navn, setNavn] = useState(() => {
    if (rute) return rute.name;
    const andre = queryClient.getQueryData<Rute[]>(ruterQuery.queryKey);
    return andre ? `Rute ${andre.length + 1}` : "";
  });
  const [valgte, setValgte] = useState<string[]>(rute?.site_ids ?? []);
  const [veier, setVeier] = useState<Vei[]>(
    () => (rute?.roads ?? []).map((r) => ({ key: nyNokkel(), kind: r.kind as VeiKind, name: r.name ?? "", geometry: r.geometry as Geometry })),
  );
  // Kjørerekkefølgen er én liste over steder («s:<id>») og veiroder («v:<nøkkel>»).
  const [orden, setOrden] = useState<string[]>(() =>
    (rute?.steps ?? []).flatMap((st) => {
      const t = st.kind === "sted" ? rute?.site_ids[st.index] : veier[st.index]?.key;
      return t ? [(st.kind === "sted" ? "s:" : "v:") + t] : [];
    }),
  );
  // Hva neste klikk i kartet gjør: tegner en vei (jobb eller transport), plasserer et nytt sted, eller velger sted.
  const [tegnerKind, setTegnerKind] = useState<VeiKind | null>(null);
  const [nyttSted, setNyttSted] = useState<string | null>(null);
  // En ny rute starter med «+ Legg til» åpen, så det er tydelig hva man gjør først.
  const [meny, setMeny] = useState(!rute);
  // Stedet man har trykket på i kartet: et lite kort spør hva man vil, i stedet for at det legges til eller fjernes med en gang.
  const [kartSted, setKartSted] = useState<string | null>(null);
  // Veien eller området som formen endres på, og om en øy (hull) tegnes i det.
  const [rediger, setRediger] = useState<string | null>(null);
  const [tegnerOy, setTegnerOy] = useState(false);
  const [detaljer, setDetaljer] = useState(false);
  const tegn = useTegning(null);
  // Veifelt: tegn et område, hent veiene i det som forslag, fjern de du ikke vil ha, og legg resten til som én veirode.
  const [feltModus, setFeltModus] = useState<"tegner" | "valg" | null>(null);
  const [forslag, setForslag] = useState<{ geometry: Geometry; length_m: number; kind?: string | null }[]>([]);
  const [uten, setUten] = useState<Set<number>>(new Set());
  const [avkortet, setAvkortet] = useState(false);
  // Del opp: tegn en ramme rundt stedene som skal over i en ny rute.
  const [delModus, setDelModus] = useState(false);
  const [nyRuteNavn, setNyRuteNavn] = useState("");
  // Slå sammen: den andre ruta som ble lagt inn, og om den skal arkiveres når denne lagres.
  const [sammenslatt, setSammenslatt] = useState<{ id: string; navn: string; steder: number; veier: number } | null>(null);
  const [arkiverSammenslatt, setArkiverSammenslatt] = useState(false);
  const alleRuter = useQuery(ruterQuery);
  // Fast sjåfør og maskin. Bare et utgangspunkt: sjåføren kan velge en annen rute, og dette kan byttes når som helst.
  const [sjafor, setSjafor] = useState(rute?.assignment.user_id ?? "");
  const [maskin, setMaskin] = useState(rute?.assignment.equipment_id ?? "");
  const medlemmer = useQuery(medlemmerQuery);
  const maskiner = useQuery(maskinerQuery);
  const sjaforer = useMemo(
    () => (medlemmer.data ?? []).filter((m) => m.role !== "kunde").map((m) => ({ id: m.id, navn: m.name, detalj: m.email })),
    [medlemmer.data],
  );
  const maskinValg = useMemo(
    () => (maskiner.data ?? []).map((m) => ({ id: m.id, navn: m.name, detalj: m.reg_number ?? m.category ?? undefined })),
    [maskiner.data],
  );
  // Bytte for én natt: lagres med en gang og endrer ikke den faste tildelingen.
  const [nattDato, setNattDato] = useState(() => new Date().toLocaleDateString("sv-SE"));
  const [nattSjafor, setNattSjafor] = useState("");
  const [nattMaskin, setNattMaskin] = useState("");
  const nyttBytte = useMutation({
    meta: { melding: () => "Byttet er lagret" },
    mutationFn: () => settNatt(rute?.id ?? "", nattDato, { user_id: nattSjafor || null, equipment_id: nattMaskin || null }),
    onSuccess: (lagret) => leggIListe(queryClient, "ruter", lagret),
  });
  const fjernBytte = useMutation({
    meta: { melding: () => "Byttet er fjernet" },
    mutationFn: (dato: string) => slettNatt(rute?.id ?? "", dato),
    onSuccess: (lagret) => leggIListe(queryClient, "ruter", lagret),
  });
  // Etter at ruten er lagret får den nye listen med bytter fra serveren, så bruk den fra cachen.
  const bytter = alleRuter.data?.find((r) => r.id === rute?.id)?.nights ?? rute?.nights ?? [];

  const kunder = useQuery(kunderQuery);
  // Rekkefølgen med det som faktisk er med: det som er tatt ut forsvinner, nytt legges bakerst (steder først).
  const rekkefolge = useMemo(() => {
    const finnes = new Set([...valgte.map((id) => "s:" + id), ...veier.map((v) => "v:" + v.key)]);
    const med = orden.filter((t) => finnes.has(t));
    const har = new Set(med);
    return [...med, ...[...finnes].filter((t) => !har.has(t))];
  }, [orden, valgte, veier]);
  // Stedene i kjørerekkefølge. Numrene i kartet, forslaget og tiden regnes fra denne.
  const iRuta = useMemo(
    () => rekkefolge.flatMap((t) => (t[0] === "s" ? steder.find((s) => s.id === t.slice(2)) ?? [] : [])),
    [rekkefolge, steder],
  );
  const bilde = JSON.stringify([navn, valgte, veier, rekkefolge, sjafor, maskin]);
  const [forste] = useState(bilde);
  const ulagret = useUlagret(bilde !== forste);
  const stegFra = (tokens: string[], stedIder: string[], vNokler: Vei[]): { kind: "sted" | "vei"; index: number }[] => {
    const iS = new Map(stedIder.map((id, i) => [id, i]));
    const iV = new Map(vNokler.map((v, i) => [v.key, i]));
    return tokens.flatMap((t): { kind: "sted" | "vei"; index: number }[] => {
      const n = t.slice(2);
      if (t[0] === "s") return iS.has(n) ? [{ kind: "sted" as const, index: iS.get(n) as number }] : [];
      return iV.has(n) ? [{ kind: "vei" as const, index: iV.get(n) as number }] : [];
    });
  };

  // Stedene som ikke er med ennå. Når ruten har steder, står de nærmeste det siste først,
  // så man legger til i kjørerekkefølge uten å lete.
  const kandidater = useMemo(() => {
    const kundenavn = new Map((kunder.data ?? []).map((k) => [k.id, k.name]));
    const siste = iRuta.at(-1);
    const fra = siste ? midtpunkt(stedGeometri(siste)) : null;
    return steder
      .filter((s) => !valgte.includes(s.id))
      .map((s) => {
        const p = midtpunkt(stedGeometri(s));
        const m = fra && p ? avstandM(fra, p) : null;
        const detalj = [s.customer_id ? kundenavn.get(s.customer_id) : null, s.address, m !== null ? `${visMeter(Math.round(m))} unna` : null]
          .filter(Boolean)
          .join(" · ");
        return { id: s.id, navn: s.name, detalj: detalj || stedTypeNavn(s.kind), m };
      })
      .sort((a, b) => (a.m ?? 0) - (b.m ?? 0));
  }, [steder, valgte, iRuta, kunder.data]);

  const omfang = useMemo(
    () => avgrensning((iRuta.length ? iRuta : steder).map(stedGeometri)),
    [iRuta, steder],
  );

  // Angre gjelder stedene, veiene og rekkefølgen.
  const innhold = useMemo(() => ({ valgte, veier, orden }), [valgte, veier, orden]);
  const historie = useAngre(innhold, (v) => {
    setValgte(v.valgte);
    setVeier(v.veier);
    setOrden(v.orden);
    setForrigeRekkefolge(null);
  });
  // Trykk på en rad i lista viser stedet eller veien i kartet.
  const [fokus, setFokus] = useState<{ nokkel: string; id: string; avgrens: LngLatBoundsLike } | null>(null);
  function visIKartet(id: string, g: Geometry | null) {
    const avgrens = avgrensning([g]);
    if (avgrens) setFokus({ nokkel: `${id}-${Date.now()}`, id, avgrens });
  }
  const geojson = useMemo(() => {
    const valgt = kartSted ?? fokus?.id;
    return stederSomGeoJson(steder, valgt ? new Set([valgt]) : undefined);
  }, [steder, kartSted, fokus?.id]);
  const veksle = (id: string) => setValgte((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id]));
  const flytt = (i: number, d: -1 | 1) => setOrden(flyttElement(rekkefolge, i, i + d));
  const dra = useDraOmsortering((fra, til) => setOrden(flyttElement(rekkefolge, fra, til)));
  const tidPaStedene = useMemo(() => {
    const tider = iRuta.map((s) => s.plan_minutes ?? s.typical_minutes ?? null).filter((m): m is number => m !== null);
    return { minutter: tider.reduce((a, b) => a + b, 0), med: tider.length };
  }, [iRuta]);
  const stedPunkter = useMemo(() => iRuta.map((s) => midtpunkt(stedGeometri(s))), [iRuta]);
  // Forslaget starter på det første stedet du har satt, så du bestemmer hvor ruta begynner.
  const [forrigeRekkefolge, setForrigeRekkefolge] = useState<string[] | null>(null);
  function foreslaRekkefolgen() {
    const nyOrden = foreslaRekkefolge(stedPunkter).map((i) => "s:" + iRuta[i].id);
    // Stedene settes inn på de samme plassene, så veirodene mellom dem blir stående.
    let k = 0;
    setForrigeRekkefolge(rekkefolge);
    setOrden(rekkefolge.map((t) => (t[0] === "s" ? nyOrden[k++] : t)));
  }
  const sparKm = forrigeRekkefolge
    ? lengdeIRekkefolge(
        forrigeRekkefolge.filter((t) => t[0] === "s").map((t) => midtpunkt(stedGeometri(steder.find((s) => s.id === t.slice(2)) as Sted))),
      ) - lengdeIRekkefolge(stedPunkter)
    : 0;

  // Raskeste kjørevei mellom stedene, hentet fra veinettet. Av/på huskes. Der en transport er tegnet for hånd, brukes den i stedet.
  const [visKjorevei, setVisKjorevei] = useState(() => localStorage.getItem("sd.kjorevei") !== "av");
  const kjoreparr = useMemo(() => {
    const ut: { fra: Sted; til: Sted }[] = [];
    for (let k = 0; k + 1 < rekkefolge.length; k++) {
      const a = rekkefolge[k];
      const b = rekkefolge[k + 1];
      if (a[0] !== "s" || b[0] !== "s") continue;
      const fra = steder.find((x) => x.id === a.slice(2));
      const til = steder.find((x) => x.id === b.slice(2));
      if (fra && til) ut.push({ fra, til });
    }
    return ut;
  }, [rekkefolge, steder]);
  const kjorevei = useQueries({
    queries: kjoreparr.map(({ fra, til }) => {
      const a = midtpunkt(stedGeometri(fra));
      const b = midtpunkt(stedGeometri(til));
      return {
        queryKey: ["kjorevei", a, b],
        queryFn: () => (a && b ? snapp(a, b) : Promise.resolve(null)),
        enabled: visKjorevei && !!a && !!b,
        staleTime: Infinity,
        retry: false,
      };
    }),
  });
  const kjoreGeo = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: kjorevei.flatMap((q) =>
        visKjorevei && q.data ? [{ type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: q.data } }] : [],
      ),
    }),
    [kjorevei, visKjorevei],
  );
  const kjoreMeter = kjoreGeo.features.reduce((sum, f) => sum + lengdeM(f.geometry.coordinates), 0);
  const kjoreVenter = visKjorevei && kjorevei.some((q) => q.isFetching);
  const kjoreFeilet = visKjorevei && kjoreparr.length > 0 && !kjoreVenter && kjorevei.every((q) => !q.data);
  const veiGeo = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: veier.map((v) => ({ type: "Feature" as const, properties: { kind: v.kind }, geometry: v.geometry })),
    }),
    [veier],
  );

  function startVei(kind: VeiKind) {
    setNyttSted(null);
    tegn.nullstill();
    tegn.setVerktoy(kind === "omrade" ? "omrade" : "vei");
    setTegnerKind(kind);
  }
  function ferdigVei() {
    if (!tegnerKind || !tegn.geometri || tegn.venter) return;
    setVeier((v) => [...v, { key: nyNokkel(), kind: tegnerKind, name: "", geometry: tegn.geometri as Geometry }]);
    tegn.nullstill();
    setTegnerKind(null);
  }
  function avbrytVei() {
    tegn.nullstill();
    setTegnerKind(null);
    setDelModus(false);
    avbrytFelt();
  }
  function startDel() {
    avbrytVei();
    setNyttSted(null);
    tegn.setVerktoy("omrade");
    setNyRuteNavn(`${navn.trim() || "Rute"} 2`);
    setDelModus(true);
  }
  const ramme = delModus && tegn.geometri?.type === "Polygon" ? tegn.geometri.coordinates[0] : null;
  const innenfor = useMemo(
    () => (ramme ? iRuta.filter((s) => { const p = midtpunkt(stedGeometri(s)); return p && punktIRing(ramme, p); }) : []),
    [ramme, iRuta],
  );
  const veierInnenfor = useMemo(
    () => (ramme ? veier.filter((v) => { const p = midtpunkt(v.geometry); return p && punktIRing(ramme, p); }) : []),
    [ramme, veier],
  );
  const tilBody = (n: string, steder: string[], roads: Vei[], archived = false) => ({
    name: n,
    site_ids: steder,
    steps: stegFra(rekkefolge, steder, roads),
    roads: roads.map((v) => ({ kind: v.kind, name: v.name.trim() || null, geometry: v.geometry })),
    archived,
  });
  const kopier = useMutation({
    meta: { melding: () => "Ruten er kopiert" },
    mutationFn: () => lagreRute(null, tilBody(`${navn.trim()} (kopi)`, valgte, veier)),
    onSuccess: (ny) => {
      leggIListe(queryClient, "ruter", ny);
      ulagret.slipp();
      navigate({ to: "/ruter/$id", params: { id: ny.id } });
    },
  });
  const delOpp = useMutation({
    meta: { melding: () => "Ruten er delt i to" },
    mutationFn: async () => {
      if (!rute) throw new Error("Lagre ruten først");
      const flyttSteder = new Set(innenfor.map((s) => s.id));
      const flyttVeier = new Set(veierInnenfor);
      const ny = await lagreRute(null, tilBody(nyRuteNavn.trim(), valgte.filter((id) => flyttSteder.has(id)), veierInnenfor));
      const igjen = await lagreRute(
        rute.id,
        tilBody(navn.trim(), valgte.filter((id) => !flyttSteder.has(id)), veier.filter((v) => !flyttVeier.has(v))),
      );
      return { ny, igjen, flyttSteder, flyttVeier };
    },
    onSuccess: ({ ny, igjen, flyttSteder, flyttVeier }) => {
      leggIListe(queryClient, "ruter", ny);
      leggIListe(queryClient, "ruter", igjen);
      setValgte((v) => v.filter((id) => !flyttSteder.has(id)));
      setVeier((v) => v.filter((x) => !flyttVeier.has(x)));
      historie.glem();
      ulagret.slipp();
      avbrytVei();
    },
  });
  function slaaSammen(annenId: string) {
    const annen = alleRuter.data?.find((r) => r.id === annenId);
    if (!annen) return;
    const nyeSteder = annen.site_ids.filter((id) => !valgte.includes(id));
    const nyeVeier = annen.roads.map((r) => ({ key: nyNokkel(), kind: r.kind as VeiKind, name: r.name ?? "", geometry: r.geometry as Geometry }));
    setValgte((v) => [...v, ...nyeSteder]);
    setVeier((v) => [...v, ...nyeVeier]);
    setSammenslatt({ id: annen.id, navn: annen.name, steder: nyeSteder.length, veier: nyeVeier.length });
  }
  function startFelt() {
    setNyttSted(null);
    setTegnerKind(null);
    tegn.nullstill();
    tegn.setVerktoy("omrade");
    setForslag([]);
    setUten(new Set());
    setFeltModus("tegner");
  }
  function avbrytFelt() {
    tegn.nullstill();
    setFeltModus(null);
    setForslag([]);
    setUten(new Set());
  }
  const finnVeier = useMutation({
    mutationFn: () => {
      const g = tegn.geometri;
      if (g?.type !== "Polygon") throw new Error("Tegn området først");
      return veierIOmrade(g.coordinates[0].slice(0, -1));
    },
    onSuccess: (r) => {
      setForslag(r.roads.map((x) => ({ geometry: x.geometry as unknown as Geometry, length_m: x.length_m, kind: x.kind })));
      setAvkortet(r.truncated);
      setUten(new Set());
      setFeltModus("valg");
    },
  });
  const valgteForslag = forslag.filter((_, i) => !uten.has(i));
  function leggTilFelt() {
    const linjer = valgteForslag.flatMap((f) => (f.geometry.type === "LineString" ? [f.geometry.coordinates] : []));
    if (linjer.length === 0) return;
    setVeier((v) => [...v, { key: nyNokkel(), kind: "jobb", name: "Veifelt", geometry: { type: "MultiLineString", coordinates: linjer } }]);
    avbrytFelt();
  }
  const forslagGeo = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: forslag.map((f, i) => ({
        type: "Feature" as const,
        properties: { kind: uten.has(i) ? "transport" : "jobb", i },
        geometry: f.geometry,
      })),
    }),
    [forslag, uten],
  );

  const nyttStedMut = useMutation({
    mutationFn: (p: Position) => lagreSted(null, { name: (nyttSted ?? "").trim(), kind: "vei", lon: p[0], lat: p[1] }),
    onSuccess: (sted) => {
      leggIListe(queryClient, "steder", sted);
      setValgte((v) => [...v, sted.id]);
      setNyttSted(null);
    },
  });

  const lagre = useMutation({
    meta: { melding: (arkiv) => (arkiv ? "Ruten er arkivert" : "Ruten er lagret") },
    mutationFn: (archived: boolean) => lagreRute(rute?.id ?? null, {
        name: navn.trim(),
        site_ids: valgte,
        steps: stegFra(rekkefolge, valgte, veier),
        roads: veier.map((v) => ({ kind: v.kind, name: v.name.trim() || null, geometry: v.geometry })),
        assignment: { user_id: sjafor || null, equipment_id: maskin || null },
        archived,
      }),
    onSuccess: async (lagret) => {
      leggIListe(queryClient, "ruter", lagret);
      const annen = sammenslatt && arkiverSammenslatt ? alleRuter.data?.find((r) => r.id === sammenslatt.id) : null;
      if (annen) {
        const arkivert = await lagreRute(annen.id, {
          name: annen.name,
          site_ids: annen.site_ids,
          steps: annen.steps,
          roads: annen.roads.map((r) => ({ kind: r.kind as VeiKind, name: r.name, geometry: r.geometry as Geometry })),
          archived: true,
        });
        leggIListe(queryClient, "ruter", arkivert);
      }
      ulagret.slipp();
      navigate({ to: "/ruter" });
    },
  });

  // Esc går ett steg tilbake, Enter gjør ferdig tegningen, Ctrl/⌘+Z angrer.
  const tast = useRef<(e: KeyboardEvent) => void>(() => {});
  tast.current = (e) => {
    if (e.defaultPrevented) return;
    const mal = e.target as HTMLElement | null;
    const iFelt = !!mal?.closest("input, textarea, select, [role=listbox], dialog");
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
      if (iFelt || tegnerKind || feltModus || delModus || tegnerOy) return;
      e.preventDefault();
      historie.angre();
    } else if (e.key === "Escape" && !iFelt) {
      if (kartSted) setKartSted(null);
      else if (tegnerOy) avbrytOy();
      else if (tegnerKind || feltModus || delModus) avbrytVei();
      else if (nyttSted !== null) setNyttSted(null);
      else if (rediger) setRediger(null);
      else if (meny) setMeny(false);
      else setDetaljer(false);
    } else if (e.key === "Enter" && !iFelt && !mal?.closest("button, a")) {
      if (tegnerOy) ferdigOy();
      else if (tegnerKind) ferdigVei();
      else if (rediger) setRediger(null);
      else return;
      e.preventDefault();
    }
  };
  useEffect(() => {
    const ved = (e: KeyboardEvent) => tast.current(e);
    window.addEventListener("keydown", ved);
    return () => window.removeEventListener("keydown", ved);
  }, []);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (navn.trim()) lagre.mutate(false);
  }

  const redigerVei = rediger ? veier.find((v) => v.key === rediger) ?? null : null;
  const aktivModus = tegnerKind !== null || feltModus !== null || delModus || nyttSted !== null || redigerVei !== null;
  const endreVei = (r: Position[][]) =>
    setVeier((l) => l.map((x) => (x.key === rediger ? { ...x, geometry: geometriAv(x.geometry, r) } : x)));
  function startOy() {
    tegn.nullstill();
    tegn.setVerktoy("omrade");
    setTegnerOy(true);
  }
  function avbrytOy() {
    tegn.nullstill();
    setTegnerOy(false);
  }
  function ferdigOy() {
    const g = tegn.geometri;
    if (g?.type === "Polygon" && redigerVei?.geometry.type === "Polygon") {
      const ytre = redigerVei.geometry;
      setVeier((l) => l.map((x) => (x.key === rediger ? { ...x, geometry: { ...ytre, coordinates: [...ytre.coordinates, g.coordinates[0]] } } : x)));
    }
    avbrytOy();
  }
  const kortSted = kartSted ? steder.find((x) => x.id === kartSted) ?? null : null;
  const kortNummer = kortSted ? iRuta.findIndex((x) => x.id === kortSted.id) + 1 : 0;
  const velgMeny = (start: () => void) => () => {
    start();
    setMeny(false);
  };
  return (
    <form onSubmit={onSubmit} className="relative h-full min-h-[480px]">
      {ulagret.dialog}
      <div className="absolute inset-0">
        <Kart
          className="h-full"
          avgrens={omfang}
          zoomTil={fokus}
          markor={tegnerKind || feltModus === "tegner" || delModus || tegnerOy || nyttSted?.trim() ? "crosshair" : undefined}
        >
          <GeoJsonLag id="steder" data={geojson} lag={stedLag("steder")} />
          <GeoJsonLag id="kjorevei" data={kjoreGeo} lag={autoTransportLag("kjorevei")} />
          <GeoJsonLag id="veiroder" data={veiGeo} lag={veirodeLag("veiroder")} />
          {(tegnerKind || feltModus === "tegner" || delModus || tegnerOy) && <GeoJsonLag id="tegning" data={tegn.visning} lag={tegneLag()} />}
          {(tegnerKind || feltModus === "tegner" || delModus || tegnerOy) && <KartKlikk onKlikk={tegn.klikk} />}
          {redigerVei && !tegnerOy && <Punktredigering ringer={ringerAv(redigerVei.geometry)} lukket={redigerVei.geometry.type === "Polygon"} onEndre={endreVei} />}
          {tegn.verktoy === "omrade" && tegn.antall > 0 && (tegnerKind === "omrade" || tegnerOy || feltModus === "tegner" || delModus) && (
            <Punktredigering ringer={[tegn.omradePunkter]} lukket={tegn.antall >= 3} onEndre={(r) => tegn.settOmrade(r[0])} />
          )}
          {feltModus === "valg" && <GeoJsonLag id="forslag" data={forslagGeo} lag={veirodeLag("forslag")} />}
          {feltModus === "valg" && (
            <VelgForslag
              onVelg={(i) =>
                setUten((u) => {
                  const n = new Set(u);
                  if (!n.delete(i)) n.add(i);
                  return n;
                })
              }
            />
          )}
          {nyttSted?.trim() && !nyttStedMut.isPending && <KartKlikk onKlikk={(p) => nyttStedMut.mutate(p)} />}
          {!tegnerKind && feltModus === null && nyttSted === null && !delModus && !redigerVei && (
            // Mens man legger til, er ett trykk på et sted nok. Ellers spør kortet hva man vil.
            <VelgFraKart onVelg={(sted) => (meny && !valgte.includes(sted) ? veksle(sted) : setKartSted(sted))} />
          )}
          {iRuta.map((s, i) =>
            s.lat != null && s.lon != null ? (
              <Markor key={s.id} lon={s.lon} lat={s.lat} onKlikk={aktivModus ? undefined : () => setKartSted(s.id)}>
                <span
                  className={
                    "tall grid size-7 -translate-y-5 place-items-center rounded-full border-2 text-sm font-semibold " +
                    (innenfor.includes(s) ? "border-on-action bg-action text-on-action" : "border-on-action bg-surface text-text")
                  }
                >
                  {i + 1}
                </span>
              </Markor>
            ) : null,
          )}
        </Kart>
      </div>
      <div className="absolute top-[68px] left-3 z-10 flex max-w-[calc(100%-1.5rem)] items-center gap-1 rounded-card border border-line bg-surface p-1.5 pr-4 lg:top-3 lg:left-[384px]">
        <button
          type="button"
          aria-label="Tilbake til ruter"
          onClick={() => navigate({ to: "/ruter" })}
          className="grid size-12 shrink-0 place-items-center rounded-control text-muted hover:bg-raised"
        >
          ‹
        </button>
        <input
          aria-label="Navn på ruten"
          value={navn}
          onChange={(e) => setNavn(e.target.value)}
          placeholder="Navn på ruten"
          required
          autoFocus={!rute}
          onFocus={(e) => !rute && e.target.select()}
          className="min-h-12 w-48 bg-transparent text-lg font-semibold outline-none placeholder:font-normal placeholder:text-muted"
        />
        <span className="hidden text-sm text-muted xl:inline">
          {rekkefolge.length === 0 ? "Tom" : `${rekkefolge.length} i ruta`}
          {tidPaStedene.med > 0 ? ` · ca. ${visMinutter(tidPaStedene.minutter)}` : ""}
        </span>
      </div>
      <div className="absolute top-3 right-3 z-10 flex gap-2 rounded-card border border-line bg-surface p-1.5">
        <SecondaryButton onClick={() => setDetaljer((d) => !d)}>Detaljer</SecondaryButton>
        <PrimaryButton type="submit" disabled={!navn.trim() || lagre.isPending}>
          {lagre.isPending ? "Lagrer …" : "Lagre"}
        </PrimaryButton>
      </div>
      {detaljer && (
        <div className="absolute top-[84px] right-3 z-20 max-h-[calc(100%-100px)] w-[min(400px,calc(100%-24px))] space-y-4 overflow-y-auto rounded-card border border-line bg-surface p-4">
          <div className="flex items-center justify-between">
            <div className="text-lg font-semibold">Detaljer</div>
            <button type="button" aria-label="Lukk" onClick={() => setDetaljer(false)} className="grid size-12 place-items-center rounded-control hover:bg-raised">
              <Ikon navn="fjern" />
            </button>
          </div>
          {(maskinValg.length > 0 || maskin) && (
            <Velger etikett="Fast maskin" plassholder="Ingen fast" valg={maskinValg} verdi={maskin} onVelg={setMaskin} tomValg="Ingen fast maskin" />
          )}
          {rute && (
            <details className="rounded-control border border-line px-3" open={bytter.length > 0}>
              <summary className="flex min-h-12 cursor-pointer items-center text-sm font-semibold">
                Bytt for én natt{bytter.length > 0 ? ` (${bytter.length})` : ""}
              </summary>
              <div className="space-y-3 pb-3">
                {bytter.length > 0 && (
                  <ul className="divide-y divide-line">
                    {bytter.map((b) => (
                      <li key={b.date} className="flex items-center gap-2 py-1">
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold">
                            {new Date(b.date + "T12:00:00").toLocaleDateString("nb-NO", { weekday: "short", day: "numeric", month: "short" })}
                          </div>
                          <div className="truncate text-sm text-muted">
                            {[b.assignment.user_name ?? "Ingen sjåfør", b.assignment.equipment_name ?? "ingen maskin"].join(" · ")}
                          </div>
                        </div>
                        <IkonKnapp navn="fjern" etikett={`Fjern bytte ${b.date}`} onClick={() => fjernBytte.mutate(b.date)} disabled={fjernBytte.isPending} />
                      </li>
                    ))}
                  </ul>
                )}
                <Field label="Natt" type="date" value={nattDato} onChange={(e) => setNattDato(e.target.value)} />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Velger etikett="Sjåfør denne natten" plassholder="Ingen" valg={sjaforer} verdi={nattSjafor} onVelg={setNattSjafor} tomValg="Ingen sjåfør" />
                  <Velger etikett="Maskin denne natten" plassholder="Ingen" valg={maskinValg} verdi={nattMaskin} onVelg={setNattMaskin} tomValg="Ingen maskin" />
                </div>
                <ErrorText>{nyttBytte.error?.message ?? fjernBytte.error?.message}</ErrorText>
                <SecondaryButton onClick={() => nyttBytte.mutate()} disabled={!nattDato || nyttBytte.isPending}>
                  Lagre bytte
                </SecondaryButton>
              </div>
            </details>
          )}

          {!delModus && (
            <>
          {rute && (
            <div className="space-y-2">
              <div className="text-sm text-muted">Ruteverktøy</div>
              {delModus ? (
                <div className="space-y-2 rounded-control border border-line p-3">
                  <div className="font-semibold">Del opp ruten</div>
                  <p className="text-sm text-muted">
                    {tegn.antall < 3
                      ? "Klikk i kartet for å tegne en ramme rundt stedene som skal over i en ny rute (minst tre hjørner)."
                      : innenfor.length + veierInnenfor.length === 0
                        ? "Ingen steder eller veier i rammen. Tegn rammen på nytt."
                        : `${innenfor.length} ${innenfor.length === 1 ? "sted" : "steder"}${veierInnenfor.length ? ` og ${veierInnenfor.length} ${veierInnenfor.length === 1 ? "vei" : "veier"}` : ""} flyttes: ${innenfor.map((s) => s.name).slice(0, 4).join(", ")}${innenfor.length > 4 ? " …" : ""}.`}
                  </p>
                  {tegn.antall >= 3 && innenfor.length < iRuta.length && <p className="text-sm text-muted">Resten blir igjen i «{navn.trim()}». Begge lagres med en gang.</p>}
                  {tegn.antall >= 3 && innenfor.length === iRuta.length && <p className="text-sm text-muted">Rammen tar med alle stedene, så ingen blir igjen. Gjør den mindre.</p>}
                  <Field label="Navn på den nye ruten" value={nyRuteNavn} onChange={(e) => setNyRuteNavn(e.target.value)} />
                  <ErrorText>{delOpp.error?.message}</ErrorText>
                  <div className="grid grid-cols-3 gap-2">
                    <SecondaryButton onClick={tegn.angre} disabled={tegn.tom}>
                      Angre
                    </SecondaryButton>
                    <SecondaryButton onClick={avbrytVei}>Avbryt</SecondaryButton>
                    <PrimaryButton
                      type="button"
                      onClick={() => delOpp.mutate()}
                      disabled={!nyRuteNavn.trim() || innenfor.length === 0 || innenfor.length === iRuta.length || delOpp.isPending}
                    >
                      Flytt
                    </PrimaryButton>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <SecondaryButton onClick={() => kopier.mutate()} disabled={!navn.trim() || kopier.isPending}>
                      Kopier ruten
                    </SecondaryButton>
                    <SecondaryButton onClick={() => { startDel(); setDetaljer(false); }} disabled={iRuta.length < 2}>
                      Del opp
                    </SecondaryButton>
                  </div>
                  <ErrorText>{kopier.error?.message}</ErrorText>
                  <Velger
                    etikett="Slå sammen med en annen rute"
                    plassholder="Velg rute"
                    valg={(alleRuter.data ?? [])
                      .filter((r) => !r.archived && r.id !== rute.id)
                      .map((r) => ({ id: r.id, navn: r.name, detalj: `${r.site_ids.length} steder` }))}
                    verdi=""
                    onVelg={(id) => id && slaaSammen(id)}
                    tomEtterValg
                  />
                  {sammenslatt && (
                    <div className="space-y-1 text-sm text-muted">
                      <p>
                        La til {sammenslatt.steder} {sammenslatt.steder === 1 ? "sted" : "steder"} og {sammenslatt.veier}{" "}
                        {sammenslatt.veier === 1 ? "vei" : "veier"} fra «{sammenslatt.navn}». Trykk «Lagre rute» for å ta vare på det.
                      </p>
                      <label className="flex min-h-12 items-center gap-2">
                        <input type="checkbox" checked={arkiverSammenslatt} onChange={(e) => setArkiverSammenslatt(e.target.checked)} />
                        Arkiver «{sammenslatt.navn}» når jeg lagrer
                      </label>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

            </>
          )}
          <ErrorText>{lagre.error?.message}</ErrorText>
          {rute && (
            <SecondaryButton onClick={() => lagre.mutate(true)} disabled={lagre.isPending}>
              Arkiver ruten
            </SecondaryButton>
          )}
          {rute && <RodeRapport ruteId={rute.id} ruteNavn={rute.name} />}
        </div>
      )}
      {!detaljer && lagre.error && (
        <div className="absolute top-[84px] right-3 z-10 rounded-card border border-line bg-surface p-3">
          <ErrorText>{lagre.error.message}</ErrorText>
        </div>
      )}
      {kortSted && !aktivModus && (
        <div role="group" aria-label={kortSted.name} className="absolute bottom-[72px] left-3 z-20 w-[min(320px,calc(100%-24px))] space-y-3 rounded-card border border-line bg-surface p-4 lg:left-[464px]">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-lg font-semibold">{kortSted.name}</div>
              <div className="text-sm text-muted">
                {[kortSted.address, stedTypeNavn(kortSted.kind), (kortSted.plan_minutes ?? kortSted.typical_minutes) ? visMinutter((kortSted.plan_minutes ?? kortSted.typical_minutes) as number) : null]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
              {kortNummer > 0 && <div className="text-sm text-muted">Nummer {kortNummer} i ruta</div>}
            </div>
            <button type="button" aria-label="Lukk" onClick={() => setKartSted(null)} className="grid size-12 shrink-0 place-items-center rounded-control hover:bg-raised">
              <Ikon navn="fjern" />
            </button>
          </div>
          {kortNummer > 0 ? (
            <SecondaryButton onClick={() => (veksle(kortSted.id), setKartSted(null))}>Ta ut av ruta</SecondaryButton>
          ) : (
            <PrimaryButton type="button" onClick={() => (veksle(kortSted.id), setKartSted(null))}>
              Legg til i ruta
            </PrimaryButton>
          )}
        </div>
      )}
      <div className="absolute bottom-[72px] left-3 z-10 max-h-[60%] lg:max-h-[calc(100%-9.5rem)] w-[min(440px,calc(100%-24px))] space-y-3 overflow-y-auto rounded-card border border-line bg-surface p-4">
        {aktivModus ? (
          <>
            {redigerVei && !tegnerOy && (
              <div className="space-y-2">
                <div className="font-semibold">Endre formen</div>
                <p className="text-sm text-muted">
                  Dra i punktene for å flytte dem. Trykk på de små prikkene mellom punktene for å sette inn et nytt punkt. Dobbeltklikk et punkt for å fjerne det.
                </p>
                {redigerVei.kind === "omrade" && (
                  <SecondaryButton onClick={startOy}>Tegn øy som ikke skal brøytes</SecondaryButton>
                )}
                {redigerVei.geometry.type === "Polygon" && redigerVei.geometry.coordinates.length > 1 && (
                  <SecondaryButton onClick={() => endreVei(ringerAv(redigerVei.geometry).slice(0, 1))}>
                    Fjern alle øyer ({redigerVei.geometry.coordinates.length - 1})
                  </SecondaryButton>
                )}
                <PrimaryButton type="button" onClick={() => setRediger(null)}>
                  Ferdig
                </PrimaryButton>
              </div>
            )}
            {tegnerOy && (
              <div className="space-y-2 rounded-control border border-line p-3">
                <div className="font-semibold">Tegner øy</div>
                <p className="text-sm text-muted">
                  {tegn.antall < 3
                    ? "Trykk i kartet rundt kanten av øya inne i området (minst tre hjørner). Det blir ikke brøyteområde der."
                    : "Dra i hjørnene om noe ikke passer, og trykk Ferdig når øya er med."}
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <SecondaryButton onClick={tegn.angre} disabled={tegn.tom}>
                    Angre
                  </SecondaryButton>
                  <SecondaryButton onClick={avbrytOy}>Avbryt</SecondaryButton>
                  <PrimaryButton type="button" onClick={ferdigOy} disabled={!tegn.geometri}>
                    Ferdig
                  </PrimaryButton>
                </div>
              </div>
            )}
            {nyttSted !== null && (
              <div className="space-y-2">
                <div className="font-semibold">Nytt sted</div>
                <Field label="Navn på stedet" value={nyttSted ?? ""} onChange={(e) => setNyttSted(e.target.value)} autoFocus />
                <p className="text-sm text-muted">
                  {nyttSted?.trim() ? "Trykk i kartet der stedet ligger." : "Skriv navnet først, så trykker du i kartet."}
                </p>
                <ErrorText>{nyttStedMut.error?.message}</ErrorText>
                <SecondaryButton onClick={() => setNyttSted(null)}>Avbryt</SecondaryButton>
              </div>
            )}
            {feltModus !== null ? (

              <div className="space-y-2 rounded-control border border-line p-3">
                <div className="font-semibold">Veifelt</div>
                {feltModus === "tegner" ? (
                  <>
                    <p className="text-sm text-muted">
                      {tegn.antall < 3
                        ? "Klikk i kartet for å tegne hjørnene rundt veifeltet (minst tre). Området kan være omtrent 3 × 3 km."
                        : "Trykk «Finn veier» når området dekker veiene du vil ha."}
                    </p>
                    <ErrorText>{finnVeier.error?.message}</ErrorText>
                    <div className="grid grid-cols-3 gap-2">
                      <SecondaryButton onClick={tegn.angre} disabled={tegn.tom}>
                        Angre
                      </SecondaryButton>
                      <SecondaryButton onClick={avbrytFelt}>Avbryt</SecondaryButton>
                      <PrimaryButton type="button" onClick={() => finnVeier.mutate()} disabled={!tegn.geometri || finnVeier.isPending}>
                        {finnVeier.isPending ? "Henter …" : "Finn veier"}
                      </PrimaryButton>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-sm text-muted">
                      {forslag.length === 0
                        ? "Fant ingen veier i området. Prøv et annet område."
                        : `Fant ${forslag.length} veistykker, ${visMeter(Math.round(forslag.reduce((s, f) => s + f.length_m, 0)))}. Trykk på en vei i kartet for å ta den ut (grå, stiplet) eller sette den inn igjen.`}
                    </p>
                    {avkortet && <p className="text-sm text-muted">Området var stort, så det kan mangle veier. Tegn et mindre område for å få med alt.</p>}
                    <div className="grid grid-cols-2 gap-2">
                      <SecondaryButton onClick={avbrytFelt}>Avbryt</SecondaryButton>
                      <PrimaryButton type="button" onClick={leggTilFelt} disabled={valgteForslag.length === 0}>
                        Legg til {valgteForslag.length}
                      </PrimaryButton>
                    </div>
                  </>
                )}
              </div>
            ) : tegnerKind !== null ? (
              <div className="space-y-2 rounded-control border border-line p-3">
                <div className="font-semibold">{tegnerKind === "omrade" ? "Tegner område" : `Tegner ${veiKindNavn[tegnerKind].toLowerCase()}vei`}</div>
                <p className="text-sm text-muted">
                  {tegnerKind === "omrade"
                    ? tegn.antall < 3
                      ? "Trykk i kartet rundt kantene, for eksempel rundt en parkeringsplass eller et bygg (minst tre hjørner)."
                      : "Fortsett langs kanten, og trykk Ferdig når flaten dekker stedet."
                    : tegn.venter
                    ? "Følger veien …"
                    : tegn.antall === 0
                      ? "Klikk i kartet der veien starter."
                      : tegn.antall === 1
                        ? "Klikk der veien slutter, eller et stykke videre."
                        : "Fortsett å klikke, og trykk Ferdig når veien er tegnet."}
                </p>
                {tegnerKind !== "omrade" && (
                  <label className="flex min-h-12 items-center gap-2 text-sm">
                    <input type="checkbox" checked={tegn.folgVeien} onChange={(e) => tegn.setFolgVeien(e.target.checked)} />
                    Følg veien
                  </label>
                )}
                {tegnerKind !== "omrade" && tegn.folgVeien && tegn.snapperIkke && (
                  <p className="text-sm text-muted">Veinettet svarer ikke, så streken følger klikkene dine.</p>
                )}
                <div className="grid grid-cols-3 gap-2">
                  <SecondaryButton onClick={tegn.angre} disabled={tegn.tom}>
                    Angre
                  </SecondaryButton>
                  <SecondaryButton onClick={avbrytVei}>Avbryt</SecondaryButton>
                  <PrimaryButton type="button" onClick={ferdigVei} disabled={!tegn.geometri || tegn.venter}>
                    Ferdig
                  </PrimaryButton>
                </div>
              </div>
            ) : null}
            {delModus && (
              <>
          {rute && (
            <div className="space-y-2">
              <div className="text-sm text-muted">Ruteverktøy</div>
              {delModus ? (
                <div className="space-y-2 rounded-control border border-line p-3">
                  <div className="font-semibold">Del opp ruten</div>
                  <p className="text-sm text-muted">
                    {tegn.antall < 3
                      ? "Klikk i kartet for å tegne en ramme rundt stedene som skal over i en ny rute (minst tre hjørner)."
                      : innenfor.length + veierInnenfor.length === 0
                        ? "Ingen steder eller veier i rammen. Tegn rammen på nytt."
                        : `${innenfor.length} ${innenfor.length === 1 ? "sted" : "steder"}${veierInnenfor.length ? ` og ${veierInnenfor.length} ${veierInnenfor.length === 1 ? "vei" : "veier"}` : ""} flyttes: ${innenfor.map((s) => s.name).slice(0, 4).join(", ")}${innenfor.length > 4 ? " …" : ""}.`}
                  </p>
                  {tegn.antall >= 3 && innenfor.length < iRuta.length && <p className="text-sm text-muted">Resten blir igjen i «{navn.trim()}». Begge lagres med en gang.</p>}
                  {tegn.antall >= 3 && innenfor.length === iRuta.length && <p className="text-sm text-muted">Rammen tar med alle stedene, så ingen blir igjen. Gjør den mindre.</p>}
                  <Field label="Navn på den nye ruten" value={nyRuteNavn} onChange={(e) => setNyRuteNavn(e.target.value)} />
                  <ErrorText>{delOpp.error?.message}</ErrorText>
                  <div className="grid grid-cols-3 gap-2">
                    <SecondaryButton onClick={tegn.angre} disabled={tegn.tom}>
                      Angre
                    </SecondaryButton>
                    <SecondaryButton onClick={avbrytVei}>Avbryt</SecondaryButton>
                    <PrimaryButton
                      type="button"
                      onClick={() => delOpp.mutate()}
                      disabled={!nyRuteNavn.trim() || innenfor.length === 0 || innenfor.length === iRuta.length || delOpp.isPending}
                    >
                      Flytt
                    </PrimaryButton>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <SecondaryButton onClick={() => kopier.mutate()} disabled={!navn.trim() || kopier.isPending}>
                      Kopier ruten
                    </SecondaryButton>
                    <SecondaryButton onClick={() => { startDel(); setDetaljer(false); }} disabled={iRuta.length < 2}>
                      Del opp
                    </SecondaryButton>
                  </div>
                  <ErrorText>{kopier.error?.message}</ErrorText>
                  <Velger
                    etikett="Slå sammen med en annen rute"
                    plassholder="Velg rute"
                    valg={(alleRuter.data ?? [])
                      .filter((r) => !r.archived && r.id !== rute.id)
                      .map((r) => ({ id: r.id, navn: r.name, detalj: `${r.site_ids.length} steder` }))}
                    verdi=""
                    onVelg={(id) => id && slaaSammen(id)}
                    tomEtterValg
                  />
                  {sammenslatt && (
                    <div className="space-y-1 text-sm text-muted">
                      <p>
                        La til {sammenslatt.steder} {sammenslatt.steder === 1 ? "sted" : "steder"} og {sammenslatt.veier}{" "}
                        {sammenslatt.veier === 1 ? "vei" : "veier"} fra «{sammenslatt.navn}». Trykk «Lagre rute» for å ta vare på det.
                      </p>
                      <label className="flex min-h-12 items-center gap-2">
                        <input type="checkbox" checked={arkiverSammenslatt} onChange={(e) => setArkiverSammenslatt(e.target.checked)} />
                        Arkiver «{sammenslatt.navn}» når jeg lagrer
                      </label>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
              </>
            )}
          </>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3">
              <div className="text-lg font-semibold">Ruta</div>
              {historie.kanAngre && (
                <button type="button" onClick={historie.angre} title="Ctrl+Z" className="ml-auto min-h-12 rounded-control px-3 text-sm font-semibold text-link hover:bg-raised">
                  Angre
                </button>
              )}
              <SecondaryButton aria-expanded={meny} onClick={() => setMeny((m) => !m)}>
                {!meny && <Ikon navn="pluss" />}
                {meny ? "Ferdig med å legge til" : "Legg til"}
              </SecondaryButton>
            </div>
            {meny && (
              <div className="space-y-2">
                <Velger
                  etikett="Trykk på stedene i kartet, eller søk"
                  plassholder={iRuta.length ? "Søk sted, nærmeste først" : "Søk sted eller kunde"}
                  valg={kandidater}
                  verdi=""
                  onVelg={(id) => id && veksle(id)}
                  tomEtterValg
                />
                <div className="grid grid-cols-2 gap-2">
                  <MenyValg onClick={velgMeny(() => (avbrytVei(), setNyttSted("")))}>Nytt sted</MenyValg>
                  <MenyValg onClick={velgMeny(() => startVei("jobb"))}>Tegn vei</MenyValg>
                  <MenyValg onClick={velgMeny(() => startVei("omrade"))}>Tegn område</MenyValg>
                  <MenyValg onClick={velgMeny(startFelt)}>Hent flere veier</MenyValg>
                </div>
              </div>
            )}
          <Velger etikett="Fast sjåfør" plassholder="Søk person" valg={sjaforer} verdi={sjafor} onVelg={setSjafor} tomValg="Ingen fast sjåfør" />
          <div>
            {rekkefolge.length === 0 ? (
              !meny && <Empty>Trykk «Legg til», eller på et sted i kartet.</Empty>
            ) : (
              <ol className="divide-y divide-line rounded-control border border-line">
                {rekkefolge.map((t, i) => {
                  const rad = (
                    <>
                      <span
                        {...dra.handtak(i)}
                        title="Dra for å flytte, eller bruk piltastene"
                        role="button"
                        tabIndex={0}
                        aria-label={`Flytt nummer ${i + 1} i ruten`}
                        onKeyDown={(e) => {
                          const d = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
                          if (!d) return;
                          e.preventDefault();
                          if (i + d >= 0 && i + d < rekkefolge.length) flytt(i, d as -1 | 1);
                        }}
                        className="grid size-12 shrink-0 cursor-grab place-items-center rounded-control text-muted hover:bg-raised active:cursor-grabbing"
                      >
                        <Ikon navn="dra" />
                      </span>
                      <span className="tall w-6 text-sm font-semibold text-muted">
                        {t[0] === "s" ? iRuta.findIndex((x) => x.id === t.slice(2)) + 1 : ""}
                      </span>
                    </>
                  );
                  const knapper = (navn: string, fjern: () => void) => (
                    <>
                      {/* Pilene trengs bare uten mus: berøringsskjerm kan ikke dra. */}
                      <span className="contents pointer-fine:hidden">
                        <IkonKnapp navn="opp" etikett={`Flytt ${navn} opp`} onClick={() => flytt(i, -1)} disabled={i === 0} />
                        <IkonKnapp navn="ned" etikett={`Flytt ${navn} ned`} onClick={() => flytt(i, 1)} disabled={i === rekkefolge.length - 1} />
                      </span>
                      <IkonKnapp navn="fjern" etikett={`Ta ${navn} ut av ruten`} onClick={fjern} />
                    </>
                  );
                  const klasse =
                    "flex items-center gap-1 py-1 pr-1 pl-1 " +
                    (dra.fra === i ? "opacity-40 " : "") +
                    (dra.over === i && dra.fra !== null && dra.fra !== i ? "bg-raised" : "");
                  if (t[0] === "s") {
                    const s = steder.find((x) => x.id === t.slice(2));
                    if (!s) return null;
                    return (
                      <li key={t} {...dra.rad(i)} className={klasse}>
                        {rad}
                        <button type="button" title="Vis i kartet" onClick={() => visIKartet(s.id, stedGeometri(s))} className="min-h-12 min-w-0 flex-1 text-left">
                          <div className="truncate font-semibold">{s.name}</div>
                          <div className="truncate text-xs text-muted">
                            {stedTypeNavn(s.kind)}
                            {(s.plan_minutes ?? s.typical_minutes) ? ` · ${visMinutter((s.plan_minutes ?? s.typical_minutes) as number)}` : ""}
                          </div>
                        </button>
                        {knapper(s.name, () => veksle(s.id))}
                      </li>
                    );
                  }
                  const v = veier.find((x) => x.key === t.slice(2));
                  if (!v) return null;
                  return (
                    <li key={t} {...dra.rad(i)} className={klasse}>
                      {rad}
                      <button
                        type="button"
                        title="Vis i kartet"
                        aria-label={`Vis ${v.name || veiKindNavn[v.kind].toLowerCase()} i kartet`}
                        onClick={() => visIKartet(v.key, v.geometry)}
                        className="grid h-12 w-8 shrink-0 place-items-center"
                      >
                      <span className={"h-1 w-6 shrink-0 rounded-full " + (v.kind === "jobb" ? "bg-ok" : v.kind === "omrade" ? "bg-ok/40 border border-ok" : "border-t-2 border-dashed border-muted")} />
                      </button>
                      <div className="min-w-0 flex-1">
                        <input
                          aria-label={`Navn på veiroden (${veiKindNavn[v.kind].toLowerCase()})`}
                          value={v.name}
                          placeholder={v.kind === "jobb" ? "Navn, f.eks. Furuveien" : v.kind === "omrade" ? "Navn, f.eks. Parkeringen" : "Transport (valgfritt navn)"}
                          onChange={(e) => setVeier((l) => l.map((x) => (x.key === v.key ? { ...x, name: e.target.value } : x)))}
                          className="min-h-12 w-full bg-transparent font-semibold outline-none placeholder:font-normal placeholder:text-muted"
                        />
                        <div className="tall text-xs text-muted">
                          {veiKindNavn[v.kind]}
                          {v.geometry.type === "Polygon" && ` · ${Math.round(arealUtenOyer(v.geometry)).toLocaleString("nb-NO")} m²${v.geometry.coordinates.length > 1 ? ` · ${v.geometry.coordinates.length - 1} ${v.geometry.coordinates.length === 2 ? "øy" : "øyer"}` : ""}`}
                          {v.geometry.type === "LineString" && ` · ${visMeter(Math.round(lengdeM(v.geometry.coordinates)))}`}
                          {v.geometry.type === "MultiLineString" &&
                            ` · ${v.geometry.coordinates.length} veier, ${visMeter(Math.round(v.geometry.coordinates.reduce((sum, l) => sum + lengdeM(l), 0)))}`}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => (setMeny(false), setRediger(v.key))}
                        className="min-h-12 shrink-0 rounded-control px-2 text-sm font-semibold text-link hover:bg-raised"
                      >
                        Form
                      </button>
                      {knapper(v.name || veiKindNavn[v.kind].toLowerCase() + "veien", () => setVeier((l) => l.filter((x) => x.key !== v.key)))}
                    </li>
                  );
                })}
              </ol>
            )}
            {kjoreparr.length > 0 && (
              <div className="mt-2">
                <label className="flex min-h-12 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={visKjorevei}
                    onChange={(e) => {
                      setVisKjorevei(e.target.checked);
                      localStorage.setItem("sd.kjorevei", e.target.checked ? "pa" : "av");
                    }}
                  />
                  <span>
                    Vis raskeste kjørevei mellom stedene
                    {visKjorevei && kjoreMeter > 0 && <span className="text-muted"> · ca. {visMeter(Math.round(kjoreMeter))}</span>}
                    {kjoreVenter && <span className="text-muted"> · henter …</span>}
                  </span>
                </label>
                {kjoreFeilet && <p className="text-sm text-muted">Veinettet svarer ikke, så kjøreveien vises ikke.</p>}
              </div>
            )}
            {iRuta.length > 0 && (
              <p className="mt-2 text-sm text-muted">
                {tidPaStedene.med === 0
                  ? "Ingen av stedene har tid ennå. Sett tid på stedet, så regner ruta ut hvor lenge den tar."
                  : `Ca. ${visMinutter(tidPaStedene.minutter)} på stedene${tidPaStedene.med < iRuta.length ? ` (${tidPaStedene.med} av ${iRuta.length} har tid)` : ""}. Kjøring kommer i tillegg.`}
              </p>
            )}
            {iRuta.length >= 3 && (
              <div className="mt-2 space-y-1">
                <SecondaryButton onClick={foreslaRekkefolgen}>Foreslå rekkefølge</SecondaryButton>
                <p className="text-sm text-muted">
                  Starter på «{iRuta[0].name}» og tar nærmeste sted hele veien. Du kan dra om etterpå.
                  {forrigeRekkefolge && sparKm > 50 && ` Kortere med ${visMeter(Math.round(sparKm))}.`}
                  {forrigeRekkefolge && (
                    <>
                      {" "}
                      <button
                        type="button"
                        className="font-semibold text-link"
                        onClick={() => {
                          setOrden(forrigeRekkefolge);
                          setForrigeRekkefolge(null);
                        }}
                      >
                        Angre
                      </button>
                    </>
                  )}
                </p>
              </div>
            )}
          </div>
          </>
        )}
      </div>
    </form>
  );
}

function VelgForslag({ onVelg }: { onVelg: (i: number) => void }) {
  useKartKlikk(
    (e) => {
      const i = e.features?.[0]?.properties?.i;
      if (typeof i === "number") onVelg(i);
    },
    ["forslag-jobb", "forslag-transport"],
  );
  return null;
}

function KartKlikk({ onKlikk }: { onKlikk: (p: Position) => void }) {
  useKartKlikk((e) => onKlikk([e.lngLat.lng, e.lngLat.lat]));
  return null;
}

function VelgFraKart({ onVelg }: { onVelg: (id: string) => void }) {
  useKartKlikk((e) => {
    const id = e.features?.[0]?.properties?.id;
    if (typeof id === "string") onVelg(id);
  }, klikkbareStedLag("steder"));
  return null;
}

function MenyValg({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <button type="button" onClick={onClick} className="min-h-12 rounded-control border border-line bg-bg px-3 text-sm font-medium hover:bg-raised">
      {children}
    </button>
  );
}

function IkonKnapp({
  navn,
  etikett,
  ...rest
}: { navn: "opp" | "ned" | "fjern"; etikett: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      aria-label={etikett}
      title={etikett}
      {...rest}
      className="grid size-12 place-items-center rounded-control text-muted hover:bg-raised disabled:opacity-30"
    >
      <Ikon navn={navn} />
    </button>
  );
}
