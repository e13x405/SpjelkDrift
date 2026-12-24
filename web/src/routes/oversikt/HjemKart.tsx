// Kartet som fyller Hjem. Det viser det siden handler om akkurat nå: rutene med sjåføren sin når det er stille, bilene
// når det brøytes, og den siste brøytingen spilt av på nytt.
import { useQueries, useQuery } from "@tanstack/react-query";
import type { Feature, FeatureCollection, Geometry, Position } from "geojson";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Ikon } from "../../ikoner";
import { Bilmerke } from "../../kart/Bilmerke";
import { avgrensning, GeoJsonLag, Kart, useKartKlikk } from "../../kart/Kart";
import { avspillingLag, klikkbareStedLag, liveStedLag, ruteStedLag, ruteStrekLag, veirodeLag } from "../../kart/lag";
import { Markor } from "../../kart/Markor";
import { lagBilspor, sporTil, type Bilspor } from "../../lib/avspilling";
import { heltSporQuery, stederQuery, turQuery } from "../../lib/drift";
import { avstandM } from "../../lib/geo";
import { retningFraSpor } from "../../lib/retning";
import { stedPunkt, strekk, type Stedkart } from "../../lib/rute";
import { klokke } from "../../lib/tekst";
import type { LiveTur, Rute, Tur, TurOppsummering } from "../../lib/typer";
import { Profilbilde } from "../../Profilbilde";
import { useKjorevei } from "../ruter/kjorevei";
import { stedGeometri } from "../steder/felles";
import { Bil, posisjon, Spor, stederMedTilstand } from "./Live";

export type Kartinnhold =
  | { type: "ruter"; ruter: Rute[]; valgt: string | null; pekt: string | null; onVelg: (id: string) => void; onPek: (id: string | null) => void }
  | { type: "ute"; turer: LiveTur[]; valgt: string | null; onVelg: (id: string) => void }
  | { type: "avspilling"; turer: TurOppsummering[] };

/** Panelet til venstre på store skjermer, med luften rundt. Må følge bredden i HjemSesong. */
const PANEL_PX = 424;
/** Avspillingen har klokka nederst i kartet. */
const KLOKKE_PX = 56;
const INGEN: Stedkart = new Map();
const samling = (features: Feature[]): FeatureCollection => ({ type: "FeatureCollection", features });

export function HjemKart({ innhold }: { innhold: Kartinnhold }) {
  const data = useQuery(stederQuery).data;
  const steder = useMemo<Stedkart>(() => (data ? new Map(data.map((s) => [s.id, s])) : INGEN), [data]);
  const [sporOmfang, setSporOmfang] = useState<{ nokkel: string; avgrens: NonNullable<ReturnType<typeof avgrensning>> } | null>(null);

  const zoomTil = useMemo(() => {
    if (innhold.type === "avspilling") return sporOmfang;
    if (steder.size === 0) return null;
    const { valgt } = innhold;
    const geometrier =
      innhold.type === "ruter"
        ? innhold.ruter.filter((r) => !valgt || r.id === valgt).flatMap((r) => ruteGeometrier(r, steder))
        : innhold.turer.filter((t) => !valgt || t.trip_id === valgt).flatMap((t) => [posisjon(t), ...t.stops.map((s): Geometry => ({ type: "Point", coordinates: [s.lon, s.lat] }))]);
    const b = avgrensning(geometrier);
    return b && { nokkel: `${innhold.type}-${valgt ?? "alle"}`, avgrens: b };
  }, [innhold, steder, sporOmfang]);
  // Kartet åpner rett på innholdet. Etterpå glir det mellom utsnittene.
  const [start, setStart] = useState(zoomTil?.avgrens ?? null);
  useEffect(() => {
    if (!start && zoomTil) setStart(zoomTil.avgrens);
  }, [start, zoomTil]);

  const dekket = () => ({ venstre: window.matchMedia("(min-width: 1024px)").matches ? PANEL_PX : 0, bunn: innhold.type === "avspilling" ? KLOKKE_PX : 0 });
  return (
    <Kart rolig className="size-full" avgrens={start} zoomTil={zoomTil} dekket={dekket}>
      {innhold.type === "ruter" && <Rutene {...innhold} steder={steder} />}
      {innhold.type === "ute" && <Bilene {...innhold} steder={steder} />}
      {innhold.type === "avspilling" && <Avspilling turer={innhold.turer} onOmfang={setSporOmfang} />}
    </Kart>
  );
}

const ruteGeometrier = (r: Rute, steder: Stedkart) => [
  ...r.site_ids.flatMap((id) => steder.get(id) ?? []).map(stedGeometri),
  ...r.roads.map((v) => v.geometry as unknown as Geometry),
];

/** Stedet nærmest midten av ruta, så bildet av sjåføren står på ruta og langt fra naboruta. */
function midtsted(r: Rute, steder: Stedkart): Position | null {
  const punkter = r.site_ids.map((id) => stedPunkt(steder.get(id))).filter((x): x is Position => !!x);
  if (punkter.length === 0) return null;
  const midt = [0, 1].map((i) => punkter.reduce((s, x) => s + x[i]!, 0) / punkter.length);
  return punkter.reduce((b, x) => (avstandM(x, midt) < avstandM(b, midt) ? x : b));
}

function Rutene({ ruter, valgt, pekt, onVelg, onPek, steder }: Extract<Kartinnhold, { type: "ruter" }> & { steder: Stedkart }) {
  const framme = valgt ?? pekt;
  const rute = ruter.find((r) => r.id === valgt) ?? null;
  const par = useMemo(() => (rute ? strekk(rute, steder) : []), [rute, steder]);
  const { linjer } = useKjorevei(par);
  const hentet = linjer.filter(Boolean).length;
  const tilstand = (id: string) => (id === framme ? "med" : valgt ? "andre" : "oversikt");

  const streker = useMemo(
    () =>
      samling(
        ruter.map((r) => ({
          type: "Feature",
          properties: { rute: r.id, tilstand: tilstand(r.id) },
          geometry: { type: "MultiLineString", coordinates: r.id === rute?.id ? par.map((p, i): Position[] => linjer[i] ?? p) : strekk(r, steder) },
        })),
      ),
    // Linjene er en ny liste hver gang, så vi ser på hvor mange som er kommet.
    [ruter, steder, rute, framme, par, hentet],
  );
  const stedGeo = useMemo(
    () =>
      samling(
        ruter.flatMap((r) =>
          r.site_ids.flatMap((id): Feature[] => {
            const s = steder.get(id);
            const geometry = s && stedGeometri(s);
            return geometry ? [{ type: "Feature", properties: { id, rute: r.id, tilstand: tilstand(r.id) }, geometry }] : [];
          }),
        ),
      ),
    [ruter, steder, valgt, framme],
  );
  const veier = useMemo(
    () => samling((rute?.roads ?? []).map((v): Feature => ({ type: "Feature", properties: { kind: v.kind }, geometry: v.geometry as unknown as Geometry }))),
    [rute],
  );
  useKartKlikk(
    (e) => {
      const id = e.features?.[0]?.properties.rute as string | undefined;
      if (id) onVelg(id);
    },
    [...klikkbareStedLag("hjem-steder"), "hjem-ruter-treff"],
  );

  return (
    <>
      <GeoJsonLag id="hjem-ruter" data={streker} lag={ruteStrekLag("hjem-ruter")} />
      <GeoJsonLag id="hjem-veier" data={veier} lag={veirodeLag("hjem-veier")} />
      <GeoJsonLag id="hjem-steder" data={stedGeo} lag={ruteStedLag("hjem-steder")} />
      {ruter.map((r) => {
        const p = midtsted(r, steder);
        const sjafor = r.assignment_for_date ?? r.assignment;
        const med = r.id === framme;
        return (
          p && (
            <Markor key={r.id} lon={p[0]!} lat={p[1]!} onKlikk={() => onVelg(r.id)}>
              <div title={`${r.name}: ${sjafor.user_name ?? "ingen sjåfør"}`} onMouseEnter={() => onPek(r.id)} onMouseLeave={() => onPek(null)} className={"relative " + (valgt && !med ? "opacity-40" : "")}>
                {sjafor.user_name ? (
                  <Profilbilde
                    brukerId={sjafor.user_id ?? undefined}
                    navn={sjafor.user_name}
                    className={"size-11 border-[3px] text-sm " + (med ? "border-action bg-action text-on-action" : "border-bg bg-text text-bg")}
                  />
                ) : (
                  <span className="grid size-11 place-items-center rounded-full border-[3px] border-crit bg-bg text-lg font-semibold text-crit">?</span>
                )}
                {med && <span className="absolute top-full left-1/2 mt-1 -translate-x-1/2 rounded-full bg-bg px-2 py-0.5 text-xs font-semibold whitespace-nowrap">{r.name}</span>}
              </div>
            </Markor>
          )
        );
      })}
    </>
  );
}

function Bilene({ turer, valgt, onVelg, steder }: Extract<Kartinnhold, { type: "ute" }> & { steder: Stedkart }) {
  const valgtTur = turer.find((t) => t.trip_id === valgt) ?? null;
  const stederGeo = useMemo(() => stederMedTilstand([...steder.values()], turer, valgtTur), [steder, turer, valgtTur]);
  return (
    <>
      <GeoJsonLag id="hjem-ute" data={stederGeo} lag={liveStedLag("hjem-ute")} />
      {turer.map((t) => (
        <Spor key={t.trip_id} turId={t.trip_id} helt={t.trip_id === valgt} />
      ))}
      {turer.map((t) =>
        t.lat != null && t.lon != null ? (
          <Markor key={t.trip_id} lon={t.lon} lat={t.lat} onKlikk={() => onVelg(t.trip_id)}>
            <Bil tur={t} valgt={t.trip_id === valgt} />
          </Markor>
        ) : null,
      )}
    </>
  );
}

/** Et sted på en av turene, og når bilen var ferdig der (ms). */
interface Stopp {
  punkt: Position;
  tilstand: "ferdig" | "hoppet_over" | "venter";
  tid: number;
}

function stoppPaa(t: Tur): Stopp[] {
  return t.stops.map((s) => {
    const tid = s.left_at ?? s.arrived_at;
    return {
      punkt: [s.lon, s.lat],
      tilstand: s.status === "besokt" ? "ferdig" : s.status,
      // Et sted sjåføren har svart på uten at GPS-en så bilen der, vet vi ikke når ble tatt. Det var i hvert fall før turen sluttet.
      tid: s.status === "venter" ? Infinity : Date.parse(tid ?? t.ended_at ?? t.started_at),
    };
  });
}

/** Så lenge varer avspillingen, uansett hvor lang natta var. */
const VARIGHET_MS = 16_000;
/** Oftere enn dette gir ikke jevnere bevegelse, bare mer arbeid for maskinen. */
const BILDE_MS = 33;

function Avspilling({ turer, onOmfang }: { turer: TurOppsummering[]; onOmfang: (o: { nokkel: string; avgrens: NonNullable<ReturnType<typeof avgrensning>> }) => void }) {
  const detaljer = useQueries({ queries: turer.map((t) => turQuery(t.id)) });
  const sporene = useQueries({ queries: turer.map((t) => heltSporQuery(t.id)) });
  const klar = [...detaljer, ...sporene].every((q) => !q.isPending);
  const feil = [...detaljer, ...sporene].some((q) => q.isError);
  const nokkel = turer.map((t) => t.id).join();
  const { biler, stopp } = useMemo(() => {
    if (!klar) return { biler: [] as Bilspor[], stopp: [] as Stopp[] };
    return {
      biler: detaljer.flatMap((d, i) => (d.data && lagBilspor(d.data, sporene[i]!.data?.geometry as Geometry | null | undefined)) || []),
      stopp: detaljer.flatMap((d) => (d.data ? stoppPaa(d.data) : [])),
    };
  }, [klar, nokkel]);

  useEffect(() => {
    const b = avgrensning([...biler.map((x) => x.punkter), stopp.map((s) => s.punkt)].map((coordinates): Geometry => ({ type: "MultiPoint", coordinates })));
    if (b && biler.length > 0) onOmfang({ nokkel: `avspilling-${nokkel}`, avgrens: b });
  }, [biler]);

  if (!klar || biler.length === 0)
    return (
      <p role="status" className="absolute right-4 bottom-10 left-4 z-10 mx-auto w-fit rounded-control bg-bg px-4 py-3 text-sm text-muted lg:left-[424px]">
        {!klar ? "Henter sporene …" : feil ? "Fikk ikke hentet sporene" : "Turene har ikke noe GPS-spor å vise"}
      </p>
    );
  return <Film key={nokkel} biler={biler} stopp={stopp} />;
}

function Film({ biler, stopp }: { biler: Bilspor[]; stopp: Stopp[] }) {
  const start = Math.min(...biler.map((b) => b.tider[0]!));
  const slutt = Math.max(...biler.map((b) => b.tider.at(-1)!));
  // Den som har slått av bevegelse, får se hele natta ferdig og kan dra i tidslinja selv.
  const [rolig] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [tid, setTid] = useState(rolig ? slutt : start);
  const [spiller, setSpiller] = useState(!rolig);

  useEffect(() => {
    if (!spiller) return;
    let forrige = performance.now();
    let id = requestAnimationFrame(function neste(naa) {
      const gatt = naa - forrige;
      if (gatt >= BILDE_MS) {
        forrige = naa;
        // Har fanen ligget i bakgrunnen, fortsetter den der den var.
        setTid((t) => Math.min(slutt, t + (Math.min(gatt, 200) / VARIGHET_MS) * (slutt - start)));
      }
      id = requestAnimationFrame(neste);
    });
    return () => cancelAnimationFrame(id);
  }, [spiller, start, slutt]);
  useEffect(() => {
    if (tid >= slutt) setSpiller(false);
  }, [tid, slutt]);

  const bilene = biler.flatMap((b) => {
    const spor = sporTil(b, tid);
    return spor ? [{ b, spor }] : [];
  });
  const strek = samling(bilene.map(({ spor }) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: spor.length > 1 ? spor : [spor[0]!, spor[0]!] } })));
  // Bare tallet på hvor mange steder som er tatt avgjør om lista er ny, ellers ble alle punktene sendt til kartet for hvert bilde.
  const tatt = stopp.filter((s) => s.tid <= tid).length;
  const punkter = useMemo(
    () =>
      samling(
        stopp.map((s) => ({
          type: "Feature",
          properties: { tilstand: s.tid <= tid ? s.tilstand : "venter" },
          geometry: { type: "Point", coordinates: s.punkt },
        })),
      ),
    [stopp, tatt],
  );

  function trykk() {
    if (tid >= slutt) setTid(start);
    setSpiller((v) => !v);
  }
  return (
    <>
      <GeoJsonLag id="hjem-film" data={strek} lag={avspillingLag("hjem-film")} />
      <GeoJsonLag id="hjem-film-steder" data={punkter} lag={liveStedLag("hjem-film-steder")} />
      {bilene.map(({ b, spor }) => (
        <Markor key={b.id} lon={spor.at(-1)![0]!} lat={spor.at(-1)![1]!}>
          <Bilmerke navn={b.navn} retning={retningFraSpor({ type: "LineString", coordinates: spor })} />
        </Markor>
      ))}
      <div className="absolute right-4 bottom-10 left-4 z-10 lg:right-16 lg:left-[448px]">
        <div className="mx-auto flex max-w-2xl items-center gap-4 rounded-card border border-line bg-bg py-2 pr-5 pl-2">
          <button type="button" aria-label={spiller ? "Pause" : "Spill av"} onClick={trykk} className="grid size-12 shrink-0 place-items-center rounded-full bg-text text-bg">
            <Ikon navn={spiller ? "pause" : "spill"} />
          </button>
          <span className="tall w-16 shrink-0 text-2xl font-semibold tracking-tight">{klokke(new Date(tid).toISOString())}</span>
          <input
            type="range"
            aria-label="Klokkeslett"
            aria-valuetext={klokke(new Date(tid).toISOString())}
            min={start}
            max={slutt}
            step={1000}
            value={tid}
            onChange={(e) => {
              setSpiller(false);
              setTid(Number(e.target.value));
            }}
            style={{ "--andel": `${((tid - start) / (slutt - start || 1)) * 100}%` } as CSSProperties}
            className="tidslinje h-12 min-w-0 flex-1 cursor-pointer"
          />
          <span className="tall hidden shrink-0 text-sm text-muted sm:block">
            {stopp.filter((s) => s.tid <= tid && s.tilstand === "ferdig").length} av {stopp.length}
          </span>
        </div>
      </div>
    </>
  );
}
