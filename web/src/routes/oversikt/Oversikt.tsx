// «Live» i Brøyting: kart og pågående turer. Hovedhandlingen er «Kall ut sjåfører». Oppdateres av seg selv
// (polling). Det som trenger lederen, ligger på Hjem.
import { useQuery } from "@tanstack/react-query";
import type { Geometry } from "geojson";
import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { avgrensning, GeoJsonLag, Kart } from "../../kart/Kart";
import { sporLag, stedLag } from "../../kart/lag";
import { Markor } from "../../kart/Markor";
import { heltSporQuery, liveQuery, sporQuery, stederQuery, turloggQuery } from "../../lib/drift";
import { aktivitetNavn, klokke } from "../../lib/tekst";
import type { LiveTur } from "../../lib/typer";
import { Empty, ErrorText, PageHeader } from "../../ui";
import { stedGeometri, stederSomGeoJson } from "../steder/felles";

const iDag = () =>
  new Date()
    .toLocaleDateString("nb-NO", {
      weekday: "long",
      day: "numeric",
      month: "long",
    })
    .replace(/^./, (c) => c.toUpperCase());

/** Appen sender minst ett punkt i minuttet. Eldre enn dette har vi ikke hørt fra telefonen. */
const UTEN_KONTAKT_MS = 3 * 60_000;
/** Så lenge uten kontakt er det verdt å ringe sjåføren. */
const LENGE_BORTE_MS = 15 * 60_000;
const STAR_STILLE_MS = 5 * 60_000;

export function Oversikt({ leder = false }: { leder?: boolean }) {
  const live = useQuery(liveQuery);
  const [valgt, setValgt] = useState<string | null>(null);
  const turer = live.data ?? [];
  const ferdig = turer.reduce((s, t) => s + t.done, 0);
  const totalt = turer.reduce((s, t) => s + t.total, 0);
  const steder = useQuery(stederQuery);
  const stederGeo = useMemo(() => stederSomGeoJson(steder.data ?? []), [steder.data]);
  // Kartet viser alle stedene, så det er nyttig også før noen har startet.
  const klar = steder.isSuccess && live.isSuccess;
  const omfang = useMemo(
    () =>
      !klar
        ? null
        : avgrensning([
            ...(steder.data ?? []).map(stedGeometri),
            ...turer
              .filter((t) => t.lat != null && t.lon != null)
              .map(
                (t) =>
                  ({
                    type: "Point",
                    coordinates: [t.lon!, t.lat!],
                  }) as Geometry,
              ),
          ]),
    [klar, steder.data, turer],
  );

  const valgtTur = turer.find((t) => t.trip_id === valgt) ?? null;
  const heltSpor = useQuery({ ...heltSporQuery(valgt ?? ""), enabled: !!valgt });
  const zoomTil = useMemo(() => {
    if (!valgtTur) return null;
    const g: Geometry[] = [];
    const sporGeo = heltSpor.data?.geometry as Geometry | null | undefined;
    if (sporGeo) g.push(sporGeo);
    if (valgtTur.lat != null && valgtTur.lon != null) g.push({ type: "Point", coordinates: [valgtTur.lon, valgtTur.lat] });
    const b = avgrensning(g);
    // Nøkkelen inkluderer om sporet er kommet, så kartet zoomer på nytt når hele ruten er lastet.
    return b ? { nokkel: `${valgtTur.trip_id}-${sporGeo ? "spor" : "pos"}`, avgrens: b } : null;
  }, [valgtTur, heltSpor.data]);

  return (
    <div className="flex h-full flex-col gap-5">
      <PageHeader title="Live">
        {leder && (
          <Link to="/utkall" className="flex h-14 items-center rounded-control bg-action px-6 font-semibold text-on-action">
            Kall ut sjåfører
          </Link>
        )}
      </PageHeader>
      <p className="-mt-3 text-muted">
        {iDag()} · {turer.length === 0 ? "ingen turer i gang" : `${turer.length} ${turer.length === 1 ? "tur" : "turer"} i gang`}
        {totalt > 0 && (
          <span className="tall">
            {" "}
            · {ferdig} av {totalt} steder ferdig
          </span>
        )}
        {live.dataUpdatedAt > 0 && <span className="tall"> · oppdatert {klokke(new Date(live.dataUpdatedAt).toISOString())}</span>}
      </p>
      <ErrorText>{live.error ? `Får ikke kontakt med serveren: ${live.error.message}` : null}</ErrorText>

      <div className="grid min-h-0 flex-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Kart className="h-[420px] lg:h-[calc(100vh-15rem)] lg:min-h-[420px] lg:max-h-[640px]" avgrens={omfang} zoomTil={zoomTil}>
          <GeoJsonLag id="steder" data={stederGeo} lag={stedLag("steder")} />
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
        <section aria-label="Sjåfører" className="flex min-w-0 flex-col gap-3">
          {turer.map((t) => (
            <SjaforKort key={t.trip_id} tur={t} valgt={t.trip_id === valgt} onVelg={() => setValgt(t.trip_id === valgt ? null : t.trip_id)} />
          ))}
          {live.isSuccess && turer.length === 0 && <SisteTurer />}
        </section>
      </div>
    </div>
  );
}

/** Når ingen kjører er neste spørsmål «hva ble gjort i natt?». De siste turene siden i går, rett inn i turloggen. */
function SisteTurer() {
  const dato = (d: Date) => d.toLocaleDateString("sv-SE");
  const siste = useQuery(turloggQuery(dato(new Date(Date.now() - 864e5)), dato(new Date()), "", ""));
  const turer = [...(siste.data ?? [])].sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, 5);
  return (
    <div className="overflow-hidden rounded-card bg-surface">
      <Empty>Ingen turer i gang akkurat nå.</Empty>
      {turer.length > 0 && (
        <>
          <h2 className="px-4 pb-1 text-sm font-semibold text-muted">Siden i går</h2>
          <ul className="divide-y divide-line">
            {turer.map((t) => (
              <li key={t.id}>
                <Link to="/turlogg" search={{ id: t.id }} className="flex min-h-14 flex-col justify-center px-4 py-2 hover:bg-raised">
                  <span className="truncate font-semibold">
                    {t.user_name}
                    <span className="font-normal text-muted"> · {t.route_name ?? "Uten rute"}</span>
                  </span>
                  <span className="tall text-sm text-muted">
                    {klokke(t.started_at)}–{t.ended_at ? klokke(t.ended_at) : "pågår"}
                    {t.total > 0 && ` · ${t.visited} av ${t.total} steder`}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <Link to="/turlogg" className="flex min-h-12 items-center px-4 font-semibold text-link hover:bg-raised">
        Åpne turloggen
      </Link>
    </div>
  );
}

type Tilstand = { tone: "ok" | "warn" | "crit"; tekst: string };

/** Grønn: kjører eller står. Gul: venter på GPS eller ingen kontakt. Rød: borte i over et kvarter. */
function tilstand(t: LiveTur): Tilstand {
  if (!t.position_at) return { tone: "warn", tekst: "Venter på GPS" };
  const alder = Date.now() - new Date(t.position_at).getTime();
  // Vi vet ikke om det er dekningen, batteriet eller appen. Punktene lagres på telefonen og kommer etter.
  if (alder > UTEN_KONTAKT_MS) return { tone: alder > LENGE_BORTE_MS ? "crit" : "warn", tekst: `Ingen kontakt siden ${klokke(t.position_at)}` };
  if (t.still_since && Date.now() - new Date(t.still_since).getTime() > STAR_STILLE_MS) return { tone: "ok", tekst: `Står stille siden ${klokke(t.still_since)}` };
  return { tone: "ok", tekst: `Jobber siden ${klokke(t.started_at)}` };
}

const prikkFarge = { ok: "bg-ok", warn: "bg-warn", crit: "bg-crit" } as const;

function initialer(navn: string) {
  const d = navn.trim().split(/\s+/);
  return ((d[0]?.[0] ?? "") + (d.length > 1 ? (d[d.length - 1][0] ?? "") : "")).toUpperCase();
}

function SjaforKort({ tur, valgt, onVelg }: { tur: LiveTur; valgt: boolean; onVelg: () => void }) {
  const st = tilstand(tur);
  const andel = tur.total > 0 ? tur.done / tur.total : 0;
  return (
    <button
      type="button"
      onClick={onVelg}
      aria-pressed={valgt}
      className={"flex min-h-16 w-full flex-col gap-3 rounded-card border p-4 text-left " + (valgt ? "border-link bg-accent-bg" : "border-transparent bg-surface hover:bg-raised")}
    >
      <div className="flex items-center gap-3">
        <span className="relative shrink-0">
          {/* Profilbilde kommer når brukerne kan laste opp bilde; til da vises initialer. */}
          <span aria-hidden className="flex size-12 items-center justify-center rounded-full bg-raised font-semibold text-text">
            {initialer(tur.user_name)}
          </span>
          <span aria-hidden className={"absolute -right-0.5 -bottom-0.5 size-3.5 rounded-full border-2 border-surface " + prikkFarge[st.tone]} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-bold">{tur.user_name}</span>
          <span className="block truncate text-sm text-muted">{st.tekst}</span>
        </span>
      </div>
      <div className="text-sm">
        <span className="font-medium">{tur.route_name ?? "Uten rute"}</span>
        {tur.activity && <span className="text-muted"> · {aktivitetNavn[tur.activity]}</span>}
      </div>
      {tur.total > 0 && (
        <div className="flex items-center gap-3">
          <div className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-raised" role="progressbar" aria-valuenow={Math.round(andel * 100)} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-2 bg-text" style={{ width: `${Math.round(andel * 100)}%` }} />
          </div>
          <span className="tall shrink-0 text-sm font-semibold">{Math.round(andel * 100)} %</span>
          <span className="tall shrink-0 text-sm text-muted">
            {tur.done}/{tur.total}
          </span>
        </div>
      )}
    </button>
  );
}

function Bil({ tur, valgt }: { tur: LiveTur; valgt: boolean }) {
  return (
    <div className="flex flex-col items-center">
      <span
        className={
          "mb-1 rounded-full border border-line bg-surface px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-text " +
          (valgt ? "" : "opacity-90")
        }
      >
        {tur.user_name}
        {tur.activity && tur.activity !== "broyting" ? ` · ${aktivitetNavn[tur.activity]}` : ""}
      </span>
      <span className={"block rounded-full border-[3px] border-on-action bg-action " + (valgt ? "size-6" : "size-5")} />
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
