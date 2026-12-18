// «I dag» med brøyting: kart og pågående turer til venstre, «Trenger deg» til høyre for ledere.
// Hovedhandlingen er «Kall ut sjåfører». Oppdateres av seg selv (polling).
import { useQuery } from "@tanstack/react-query";
import type { Geometry } from "geojson";
import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { avgrensning, GeoJsonLag, Kart } from "../../kart/Kart";
import { sporLag, stedLag } from "../../kart/lag";
import { Markor } from "../../kart/Markor";
import { liveQuery, sporQuery, stederQuery } from "../../lib/drift";
import { aktivitetNavn, klokke } from "../../lib/tekst";
import type { LiveTur } from "../../lib/typer";
import { Badge, Empty, ErrorText, PageHeader, Progress } from "../../ui";
import { TrengerDeg } from "./TrengerDeg";
import { Verdi } from "./Verdi";
import { stedGeometri, stederSomGeoJson } from "../steder/felles";

const iDag = () =>
  new Date()
    .toLocaleDateString("nb-NO", {
      weekday: "long",
      day: "numeric",
      month: "long",
    })
    .replace(/^./, (c) => c.toUpperCase());

/** Hvor gammel en posisjon kan være før vi sier fra. */
const GAMMEL_MS = 5 * 60_000;

export function Oversikt({ timer = false, leder = false, topp }: { timer?: boolean; leder?: boolean; topp?: React.ReactNode }) {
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

  return (
    <div className="flex h-full flex-col gap-5">
      <PageHeader title="I dag">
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
      {topp}
      <ErrorText>{live.error ? `Får ikke kontakt med serveren: ${live.error.message}` : null}</ErrorText>

      <div className="flex min-h-0 flex-1 flex-wrap items-start gap-5">
        <div className="flex min-w-0 flex-[2_1_560px] flex-col gap-5">
          <Kart className="min-h-[420px]" avgrens={omfang}>
            <GeoJsonLag id="steder" data={stederGeo} lag={stedLag("steder")} />
            {turer.map((t) => (
              <Spor key={t.trip_id} turId={t.trip_id} />
            ))}
            {turer.map((t) =>
              t.lat != null && t.lon != null ? (
                <Markor key={t.trip_id} lon={t.lon} lat={t.lat} onKlikk={() => setValgt(t.trip_id)}>
                  <Bil tur={t} valgt={t.trip_id === valgt} />
                </Markor>
              ) : null,
            )}
          </Kart>
          <section className="min-w-0 overflow-x-auto rounded-card bg-surface">
            <ul className="divide-y divide-line md:hidden">
              {turer.map((t) => (
                <li key={t.trip_id}>
                  <button
                    type="button"
                    onClick={() => setValgt(t.trip_id === valgt ? null : t.trip_id)}
                    className={
                      "flex min-h-12 w-full flex-col gap-1.5 px-4 py-3 text-left " +
                      (t.trip_id === valgt ? "bg-accent-bg" : "hover:bg-raised")
                    }
                  >
                    <div className="flex w-full items-baseline justify-between gap-3">
                      <span className="truncate font-semibold">{t.user_name}</span>
                      <span className="tall shrink-0 text-sm text-muted">{t.position_at ? klokke(t.position_at) : "Venter på GPS"}</span>
                    </div>
                    <div className="flex w-full flex-wrap items-center gap-2 text-sm">
                      <span className="text-muted">
                        {t.route_name ?? "Uten rute"}
                        {t.activity ? ` · ${aktivitetNavn[t.activity]}` : ""}
                      </span>
                      <Status tur={t} />
                      {t.total > 0 && (
                        <span className="flex items-center gap-2">
                          <Progress verdi={t.done / t.total} />
                          <span className="tall text-muted">
                            {t.done}/{t.total}
                          </span>
                        </span>
                      )}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
            <table className="hidden w-full border-collapse md:table">
              <thead>
                <tr className="text-left text-[13px] whitespace-nowrap text-muted">
                  <th className="px-3 py-3.5 font-semibold">Sjåfør</th>
                  <th className="px-3 py-3.5 font-semibold">Rute</th>
                  <th className="px-3 py-3.5 font-semibold">Status</th>
                  <th className="px-3 py-3.5 font-semibold">Fremdrift</th>
                  <th className="px-3 py-3.5 font-semibold">Siste posisjon</th>
                </tr>
              </thead>
              <tbody>
                {turer.map((t) => (
                  <tr
                    key={t.trip_id}
                    onClick={() => setValgt(t.trip_id === valgt ? null : t.trip_id)}
                    className={
                      "cursor-pointer border-t border-line whitespace-nowrap " + (t.trip_id === valgt ? "bg-accent-bg" : "hover:bg-raised")
                    }
                  >
                    <td className="px-3 py-3.5 font-semibold">{t.user_name}</td>
                    <td className="px-3 py-3.5">
                      {t.route_name ?? <span className="text-muted">Uten rute</span>}
                      {t.activity && <span className="text-muted"> · {aktivitetNavn[t.activity]}</span>}
                    </td>
                    <td className="px-3 py-3.5">
                      <Status tur={t} />
                    </td>
                    <td className="px-3 py-3.5">
                      {t.total > 0 ? (
                        <div className="flex items-center gap-2">
                          <Progress verdi={t.done / t.total} />
                          <span className="tall text-sm text-muted">
                            {t.done}/{t.total}
                          </span>
                        </div>
                      ) : (
                        <span className="text-muted">–</span>
                      )}
                    </td>
                    <td className="tall px-3 py-3.5 text-muted">{t.position_at ? klokke(t.position_at) : "Venter på GPS"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {live.isSuccess && turer.length === 0 && <Empty>Ingen turer i gang akkurat nå.</Empty>}
          </section>
        </div>
        {leder && (
          <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-5">
            <TrengerDeg timer={timer} sesongdrift />
            <Verdi sesongdrift />
          </div>
        )}
      </div>
    </div>
  );
}

function Status({ tur }: { tur: LiveTur }) {
  if (tur.position_at && Date.now() - new Date(tur.position_at).getTime() > GAMMEL_MS)
    return <Badge tone="warn">Ingen GPS siden {klokke(tur.position_at)}</Badge>;
  return <Badge tone="info">Pågår siden {klokke(tur.started_at)}</Badge>;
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

function Spor({ turId }: { turId: string }) {
  const spor = useQuery(sporQuery(turId));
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
