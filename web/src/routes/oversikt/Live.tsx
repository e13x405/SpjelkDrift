// Sesong › Live: hvem er ute, hva gjenstår og hva er forsinket. Oppdateres av seg selv (polling).
// Hovedhandlingen er «Kall ut sjåfører». Det som trenger lederen ellers, ligger på Hjem.
import { kartmerke } from "@spjelkdrift/theme";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { FeatureCollection, Geometry } from "geojson";
import { useMemo, useState, type ReactNode } from "react";
import { avgrensning, GeoJsonLag, Kart } from "../../kart/Kart";
import { liveStedLag, sporLag } from "../../kart/lag";
import { Markor } from "../../kart/Markor";
import { heltSporQuery, liveQuery, ruterDatoQuery, sporQuery, stederQuery, turloggQuery } from "../../lib/drift";
import { gjenstar, sorterTurer, varsel, visMinutter } from "../../lib/live";
import { orgQuery } from "../../lib/queries";
import { aktivitetNavn, klokke } from "../../lib/tekst";
import type { LiveTur, Sted } from "../../lib/typer";
import { appRoute } from "../../router";
import { ErrorText, hovedKnappKlasse, Laster, PageHeader } from "../../ui";
import { stedGeometri } from "../steder/felles";
import { FerdigeTurer, IkkeStartet, IngenUte, TurRad } from "./LiveListe";
import { initialer } from "../../Profilbilde";
import { retningFraSpor } from "../../lib/retning";

/** Ruter uten tur så lenge regnes som ikke startet, og turer så gamle hører til i Turlogg. */
const VAKT_MS = 12 * 60 * 60_000;

const dato = (d: Date) => d.toLocaleDateString("sv-SE");

export function Live() {
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const leder = org.data?.role === "administrator" || org.data?.role === "driftsleder";
  const live = useQuery(liveQuery);
  const turer = useMemo(() => sorterTurer(live.data ?? []), [live.data]);

  return (
    <div className="flex h-full flex-col gap-5">
      <PageHeader title="Live" over={<Oppdatert tid={live.dataUpdatedAt} />}>
        {leder && (
          <Link to="/utkall" className={hovedKnappKlasse}>
            Kall ut sjåfører
          </Link>
        )}
      </PageHeader>
      <ErrorText>{live.error ? `Får ikke kontakt med serveren: ${live.error.message}` : null}</ErrorText>
      {live.isPending ? <Laster /> : <LiveInnhold turer={turer} leder={leder} />}
    </div>
  );
}

/** «Oppdatert 14:03», så lederen ser at tallene er ferske. */
export const Oppdatert = ({ tid }: { tid: number }) => (
  <span className="tall">
    {tid > 0 && `Oppdatert ${klokke(new Date(tid).toISOString())}`}
  </span>
);

/**
 * Tallene, kartet og listene. Brukes av Live og av Hjem mens det brøytes. `forst` står øverst ved siden av kartet, og
 * `iUtkall` er rutene som alt vises der.
 */
export function LiveInnhold({ turer, leder, forst, iUtkall = [] }: { turer: LiveTur[]; leder: boolean; forst?: ReactNode; iUtkall?: string[] }) {
  const steder = useQuery(stederQuery);
  const ruter = useQuery({ ...ruterDatoQuery(dato(new Date())), refetchInterval: 60_000 });
  const siste = useQuery({ ...turloggQuery(dato(new Date(Date.now() - 864e5)), dato(new Date())), refetchInterval: 60_000 });
  const [valgt, setValgt] = useState<string | null>(null);
  const velg = (id: string) => setValgt((v) => (v === id ? null : id));

  const valgtTur = turer.find((t) => t.trip_id === valgt) ?? null;

  // Det som er kjørt i denne vakta, og rutene ingen har begynt på.
  const { ferdige, ikkeStartet } = useMemo(() => {
    const grense = Date.now() - VAKT_MS;
    const ute = new Set(turer.map((t) => t.trip_id));
    const vakt = (siste.data ?? []).filter((t) => ute.has(t.id) || new Date(t.ended_at ?? t.started_at).getTime() > grense);
    const begynt = new Set([...vakt.map((t) => t.route_id), ...turer.map((t) => t.route_id)]);
    return {
      ferdige: vakt.filter((t) => t.ended_at && !ute.has(t.id)),
      ikkeStartet: siste.isSuccess ? (ruter.data ?? []).filter((r) => r.site_ids.length > 0 && !begynt.has(r.id)) : [],
    };
  }, [siste.data, siste.isSuccess, ruter.data, turer]);
  // Uten noen ute er det ikke noe å henge etter med: da har det kanskje ikke snødd.
  const vaktIGang = turer.length > 0 || ferdige.length > 0;

  const stederGeo = useMemo(() => stederMedTilstand(steder.data ?? [], turer, valgtTur), [steder.data, turer, valgtTur]);
  const klar = steder.isSuccess;
  const omfang = useMemo(() => {
    if (!klar) return null;
    // Er noen ute, er det rutene deres som er interessante, ikke stedene langt unna.
    const paaRute = new Set(turer.flatMap((t) => t.stops.map((s) => s.site_id)));
    const aktuelle = (steder.data ?? []).filter((s) => paaRute.size === 0 || paaRute.has(s.id));
    return avgrensning([...aktuelle.map(stedGeometri), ...turer.map(posisjon)]);
  }, [klar, steder.data, turer]);

  const heltSpor = useQuery({ ...heltSporQuery(valgt ?? ""), enabled: !!valgt });
  const zoomTil = useMemo(() => {
    if (!valgtTur) return null;
    const sporGeo = heltSpor.data?.geometry as Geometry | null | undefined;
    const b = avgrensning([sporGeo, posisjon(valgtTur), ...valgtTur.stops.map((s): Geometry => ({ type: "Point", coordinates: [s.lon, s.lat] }))]);
    // Nøkkelen inkluderer om sporet er kommet, så kartet zoomer på nytt når hele ruten er lastet.
    return b ? { nokkel: `${valgtTur.trip_id}-${sporGeo ? "spor" : "pos"}`, avgrens: b } : null;
  }, [valgtTur, heltSpor.data]);

  return (
    <>
      {turer.length > 0 && <Nokkeltall turer={turer} ikkeStartet={ikkeStartet.length} />}

      <div className="grid min-h-0 flex-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <Kart className="h-80 sm:h-[420px] lg:sticky lg:top-5 lg:h-[calc(100vh-19rem)] lg:min-h-[440px]" avgrens={omfang} zoomTil={zoomTil}>
          <GeoJsonLag id="steder" data={stederGeo} lag={liveStedLag("steder")} />
          {turer.map((t) => (
            <Spor key={t.trip_id} turId={t.trip_id} helt={t.trip_id === valgt} />
          ))}
          {turer.map((t) =>
            t.lat != null && t.lon != null ? (
              <Markor key={t.trip_id} lon={t.lon} lat={t.lat} onKlikk={() => setValgt(t.trip_id)}>
                <Bil tur={t} valgt={t.trip_id === valgt} />
              </Markor>
            ) : null,
          )}
        </Kart>
        <div className="flex min-w-0 flex-col gap-5">
          {forst}
          {turer.length > 0 && (
            <section aria-label="Sjåfører">
              <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
                {turer.map((t) => (
                  <TurRad
                    key={t.trip_id}
                    tur={t}
                    hjelper={turer.find((x) => x.trip_id === t.helps_trip_id)?.user_name}
                    valgt={t.trip_id === valgt}
                    onVelg={() => velg(t.trip_id)}
                  />
                ))}
              </ul>
            </section>
          )}
          {turer.length === 0 && <IngenUte siste={ferdige.length > 0 ? [] : (siste.data ?? []).slice(0, 5)} />}
          {vaktIGang && <IkkeStartet ruter={ikkeStartet.filter((r) => !iUtkall.includes(r.id))} leder={leder} />}
          <FerdigeTurer turer={ferdige} />
        </div>
      </div>
    </>
  );
}

const posisjon = (t: LiveTur): Geometry | null => (t.lat != null && t.lon != null ? { type: "Point", coordinates: [t.lon, t.lat] } : null);

/** Svaret på ett blikk: hvem er ute, hva gjenstår, hva er forsinket. */
function Nokkeltall({ turer, ikkeStartet }: { turer: LiveTur[]; ikkeStartet: number }) {
  const steder = gjenstar(turer);
  const sene = turer.filter((t) => t.delayed);
  const verst = sene.reduce<LiveTur | null>((v, t) => (!v || (t.delay_minutes ?? 0) > (v.delay_minutes ?? 0) ? t : v), null);
  // Turer vi ikke kan si noe om: uten kontakt, eller en rute som er kjørt for få ganger.
  const ukjent = turer.filter((t) => !t.helps_trip_id && t.expected_end == null && (t.total === 0 || t.total > t.done + t.skipped)).length;
  return (
    <dl className="grid grid-cols-3 divide-x divide-line rounded-card bg-surface py-4">
      <Tall navn="Ute nå" verdi={turer.length} detalj={ikkeStartet > 0 ? `${ikkeStartet} ${ikkeStartet === 1 ? "rute" : "ruter"} ikke startet` : "Alle rutene er startet"} />
      <Tall navn="Gjenstår" verdi={steder.igjen} detalj={steder.totalt > 0 ? `av ${steder.totalt} steder` : "Ingen kjører en rute"} />
      <Tall
        navn="Forsinket"
        verdi={sene.length}
        tone={sene.length > 0 ? "text-warn" : undefined}
        detalj={
          verst
            ? sene.length === 1
              ? `${verst.user_name}, ${visMinutter(verst.delay_minutes ?? 0)}`
              : `Mest: ${verst.user_name}, ${visMinutter(verst.delay_minutes ?? 0)}`
            : ukjent > 0
              ? `${ukjent} ${ukjent === 1 ? "tur" : "turer"} uten anslag`
              : "Alle holder vanlig tid"
        }
      />
    </dl>
  );
}

function Tall({ navn, verdi, detalj, tone = "text-text" }: { navn: string; verdi: number; detalj: string; tone?: string }) {
  return (
    <div className="flex min-w-0 flex-col px-4 sm:px-6">
      <dt className="text-sm text-muted">{navn}</dt>
      <dd className={"tall text-4xl font-semibold tracking-tight " + tone}>{verdi}</dd>
      <dd className="text-sm text-muted sm:truncate">{detalj}</dd>
    </div>
  );
}

/** Stedene med tilstanden fra turene som pågår. Er en tur valgt, dempes alt annet. */
function stederMedTilstand(steder: Sted[], turer: LiveTur[], valgt: LiveTur | null): FeatureCollection {
  const tilstand = new Map<string, string>();
  for (const t of valgt ? [valgt] : turer) {
    for (const s of t.stops) {
      const ny = s.here ? "her" : s.status === "besokt" ? "ferdig" : s.status;
      // Kjører to samme sted, gjelder det som er kjørt.
      if (tilstand.get(s.site_id) !== "ferdig") tilstand.set(s.site_id, ny);
    }
  }
  return {
    type: "FeatureCollection",
    features: steder.flatMap((s) => {
      const geometry = stedGeometri(s);
      return geometry ? [{ type: "Feature" as const, id: s.id, properties: { tilstand: tilstand.get(s.id) ?? "utenfor" }, geometry }] : [];
    }),
  };
}

const ringFarge = { ok: "border-bg", warn: "border-warn", crit: "border-crit" } as const;

/** Skjæret foran sirkelen, i enheter der 1 er én piksel fra midten av bilen. */
const SKJAER = "M-14 -20L0 -32L14 -20";
const SKJAER_VALGT = "M-14 -24L0 -36L14 -24";

function Bil({ tur, valgt }: { tur: LiveTur; valgt: boolean }) {
  const v = varsel(tur);
  const spor = useQuery(sporQuery(tur.trip_id));
  const retning = retningFraSpor(spor.data?.geometry as Geometry | null | undefined);
  // Kjører bilen sørover, står skjæret under sirkelen. Da flyttes navnet over.
  const sorover = retning != null && retning > 90 && retning < 270;
  return (
    // Bare sirkelen teller når markøren plasseres, så den står midt på bilen. Navnet henger under.
    <div className="relative">
      {retning != null && (
        <svg aria-hidden="true" viewBox="-40 -40 80 80" className="pointer-events-none absolute top-1/2 left-1/2 size-20 -translate-1/2" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <g transform={`rotate(${Math.round(retning)})`}>
            <path d={valgt ? SKJAER_VALGT : SKJAER} stroke={kartmerke.dempet} strokeWidth="10" />
            <path d={valgt ? SKJAER_VALGT : SKJAER} className="stroke-on-action" strokeWidth="5.5" />
          </g>
        </svg>
      )}
      <span
        className={
          "relative grid place-items-center rounded-full border-[3px] bg-action font-semibold text-on-action " + ringFarge[v?.tone ?? "ok"] + (valgt ? " size-12" : " size-10 text-sm")
        }
      >
        {initialer(tur.user_name)}
      </span>
      <span className={"absolute left-1/2 -translate-x-1/2 rounded-full bg-bg px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-text " + (sorover ? "bottom-full mb-1" : "top-full mt-1")}>
        {tur.user_name.split(" ")[0]}
        {tur.activity && tur.activity !== "broyting" ? ` · ${aktivitetNavn[tur.activity]}` : ""}
      </span>
    </div>
  );
}

function Spor({ turId, helt }: { turId: string; helt: boolean }) {
  const kort = useQuery({ ...sporQuery(turId), enabled: !helt });
  const hel = useQuery({ ...heltSporQuery(turId), enabled: helt });
  const spor = helt ? hel : kort;
  const geometri = spor.data?.geometry as Geometry | null | undefined;
  const data = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: geometri ? [{ type: "Feature" as const, properties: {}, geometry: geometri }] : [],
    }),
    [geometri],
  );
  return <GeoJsonLag id={`spor-${turId}`} data={data} lag={sporLag(`spor-${turId}`)} />;
}
