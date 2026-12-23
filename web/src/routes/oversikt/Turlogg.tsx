// Turlogg: tidligere brøyteturer med spor, steder og tider. Svarer på «når ble det brøytet hos …?».
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import type { Geometry } from "geojson";
import { useMemo, useState } from "react";
import { Ikon } from "../../ikoner";
import { avgrensning, GeoJsonLag, Kart } from "../../kart/Kart";
import { sporLag } from "../../kart/lag";
import { Markor } from "../../kart/Markor";
import { useRolle } from "../../lib/apper";
import { brukereQuery, brukerValg } from "../../lib/kjerne";
import { alleRuterQuery, avsluttTur, heltSporQuery, stederQuery, turloggQuery, turQuery } from "../../lib/drift";
import { visKjort } from "../../lib/geo";
import { lagreFil } from "../../lib/nedlasting";
import { useRullTilValgt } from "../../lib/rull";
import { useSnarvei } from "../../lib/snarvei";
import { aktivitetNavn, grunnNavn, klokke, stedTypeNavn, visMinutter } from "../../lib/tekst";
import type { Tur, TurOppsummering } from "../../lib/typer";
import { sesongStart } from "../../lib/timer";
import { Badge, Empty, ErrorText, Laster, PageHeader, SecondaryButton, TextButton } from "../../ui";
import { Segmenter, Velger } from "../../Velger";
import { useAvklar } from "./Avklar";
import { BildeMerker, TurBilder } from "./TurBilder";
import { Turrapport } from "./Turrapport";

type Periode = "idag" | "uke" | "maned" | "sesong";
const perioder: { verdi: Periode; navn: string }[] = [
  { verdi: "idag", navn: "I dag" },
  { verdi: "uke", navn: "Uke" },
  { verdi: "maned", navn: "Måned" },
  { verdi: "sesong", navn: "Sesong" },
];

/** Én tur som CSV (semikolon og BOM, så Excel åpner den riktig på norsk): ett steg per sted med status og tider. */
function turSomCsv(t: Tur): string {
  const celle = (v: string | number | null | undefined) => `"${String(v ?? "").replaceAll('"', '""')}"`;
  const tid = (d: string | null | undefined) => (d ? new Date(d).toLocaleString("nb-NO") : "");
  const rader = [
    ["Nr", "Sted", "Adresse", "Status", "Aktivitet", "Ankom", "Forlot"],
    ...t.stops.map((s, i) => [
      i + 1,
      s.name,
      s.address,
      stoppTekst[s.status] + (s.skip_reason ? `: ${grunnNavn[s.skip_reason]}` : ""),
      s.activities.map((a) => aktivitetNavn[a]).join(", "),
      tid(s.arrived_at),
      tid(s.left_at),
    ]),
  ];
  return "\uFEFF" + rader.map((r) => r.map(celle).join(";")).join("\r\n");
}

/** Serveren gir høyst så mange turer om gangen. */
const MAKS_TURER = 500;

/** YYYY-MM-DD i lokal tid. */
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function fraDato(p: Periode): string {
  const d = new Date();
  if (p === "uke") d.setDate(d.getDate() - 6);
  if (p === "maned") d.setDate(d.getDate() - 29);
  if (p === "sesong") return sesongStart();
  return iso(d);
}

const dagNavn = (d: string) => {
  const dag = new Date(d);
  const idag = new Date();
  const igar = new Date();
  igar.setDate(igar.getDate() - 1);
  if (iso(dag) === iso(idag)) return "I dag";
  if (iso(dag) === iso(igar)) return "I går";
  return dag.toLocaleDateString("nb-NO", { weekday: "long", day: "numeric", month: "long" }).replace(/^./, (c) => c.toUpperCase());
};

const varighet = (fra: string, til: string | null | undefined) =>
  visMinutter(((til ? new Date(til).getTime() : Date.now()) - new Date(fra).getTime()) / 60_000);

export function Turlogg() {
  // Rute, sted og valgt tur ligger i adressen, så lenken kan deles og «tilbake» virker.
  const { id: valgtId, sted = "", rute = "" } = useSearch({ strict: false }) as { id?: string; sted?: string; rute?: string };
  const navigate = useNavigate();
  const [periode, setPeriode] = useState<Periode>("uke");
  const [sjafor, setSjafor] = useState("");
  const settAdresse = (ny: { id?: string; sted?: string; rute?: string }) => {
    const alt = { id: valgtId, sted, rute, ...ny };
    navigate({ to: ".", search: { ...(alt.id ? { id: alt.id } : {}), ...(alt.sted ? { sted: alt.sted } : {}), ...(alt.rute ? { rute: alt.rute } : {}) }, replace: true });
  };
  const setValgt = (id: string | null) => settAdresse({ id: id ?? undefined });
  const filtrert = !!(rute || sted || sjafor);
  const nullstill = () => {
    setSjafor("");
    settAdresse({ rute: "", sted: "" });
  };
  useSnarvei("escape", () => setValgt(null));
  const detaljRef = useRullTilValgt<HTMLDivElement>(valgtId ?? null);

  const turer = useQuery(turloggQuery(fraDato(periode), iso(new Date()), { rute, sjafor, sted }));
  // Andre enn ledere får bare sine egne turer, og kan ikke velge sjåfør.
  const { leder } = useRolle();
  const brukere = useQuery({ ...brukereQuery, enabled: leder });
  const steder = useQuery(stederQuery);
  const ruter = useQuery(alleRuterQuery);
  // Bare turene der noe bør sjekkes. Slår seg av når alt er svart på.
  const [bareSjekk, setBareSjekk] = useState(false);
  const antallSjekk = (turer.data ?? []).filter((t) => t.to_check > 0).length;
  const kunSjekk = bareSjekk && antallSjekk > 0;
  const liste = useMemo(() => (turer.data ?? []).filter((t) => !kunSjekk || t.to_check > 0), [turer.data, kunSjekk]);
  const ruteValg = useMemo(() => (ruter.data ?? []).map((r) => ({ id: r.id, navn: r.name, ...(r.archived ? { detalj: "Slettet" } : {}) })), [ruter.data]);
  const sjaforValg = useMemo(() => brukerValg(brukere.data), [brukere.data]);
  const stedValg = useMemo(
    () => (steder.data ?? []).map((s) => ({ id: s.id, navn: s.name, detalj: [s.customer_name, s.address].filter(Boolean).join(" · ") })),
    [steder.data],
  );

  // Grupper på dag (lokal tid).
  const dager = useMemo(() => {
    const m = new Map<string, TurOppsummering[]>();
    for (const t of liste) {
      const d = iso(new Date(t.started_at));
      m.set(d, [...(m.get(d) ?? []), t]);
    }
    return [...m.entries()];
  }, [liste]);
  const sum = useMemo(() => {
    return {
      antall: liste.length,
      km: liste.reduce((s, t) => s + (t.distance_m ?? 0), 0),
      min: liste.reduce((s, t) => s + (t.ended_at ? (new Date(t.ended_at).getTime() - new Date(t.started_at).getTime()) / 60_000 : 0), 0),
    };
  }, [liste]);

  return (
    <div className="space-y-5">
      <PageHeader title={turer.isSuccess ? `${sum.antall} ${sum.antall === 1 ? "tur" : "turer"}` : "Turlogg"}>
        {sum.antall > 0 && (
          <p className="tall text-muted">
            {visMinutter(sum.min)}
            {sum.km > 0 && ` · ${visKjort(sum.km)}`}
          </p>
        )}
      </PageHeader>
      <div className="flex flex-wrap items-end gap-3">
        {/* Valgene er like høye som feltene ved siden av og står på samme linje. */}
        <div className="w-full sm:-mb-1 sm:w-auto">
          <Segmenter etikett="Periode" valg={perioder} verdi={periode} onVelg={setPeriode} />
        </div>
        <div className="w-[calc(50%-0.375rem)] sm:w-52">
          <Velger etikett="Rute" tomValg="Alle ruter" plassholder="Søk rute" valg={ruteValg} verdi={rute} onVelg={(v) => settAdresse({ rute: v })} />
        </div>
        {leder && (
          <div className="w-[calc(50%-0.375rem)] sm:w-52">
            <Velger etikett="Sjåfør" tomValg="Alle" plassholder="Søk person" valg={sjaforValg} verdi={sjafor} onVelg={setSjafor} />
          </div>
        )}
        <div className="w-full sm:w-60">
          <Velger etikett="Sted" tomValg="Alle steder" plassholder="Søk sted eller kunde" valg={stedValg} verdi={sted} onVelg={(v) => settAdresse({ sted: v })} />
        </div>
        {antallSjekk > 0 && (
          <button
            type="button"
            aria-pressed={kunSjekk}
            onClick={() => setBareSjekk(!kunSjekk)}
            className={"inline-flex h-12 items-center gap-2 rounded-control border px-4 " + (kunSjekk ? "border-text bg-raised font-medium" : "border-line bg-bg hover:bg-raised")}
          >
            Bør sjekkes
            <span className="tall font-semibold text-warn">{antallSjekk}</span>
          </button>
        )}
        {filtrert && <TextButton onClick={nullstill}>Nullstill</TextButton>}
      </div>
      {turer.data?.length === MAKS_TURER && <p className="text-sm text-muted">Bare de {MAKS_TURER} nyeste vises. Velg kortere periode eller en rute.</p>}
      <div className="flex flex-wrap items-start gap-5">
        <div className="min-w-0 flex-[1_1_380px] space-y-4">
          <ErrorText>{turer.error?.message}</ErrorText>
          {turer.isPending ? (
            <Laster />
          ) : dager.length === 0 ? (
            <Empty>{sted ? "Ingen turer innom dette stedet i perioden." : sjafor ? "Ingen turer med dette filteret i perioden." : rute ? "Ingen turer på denne ruta i perioden." : "Ingen turer i perioden."}</Empty>
          ) : (
            dager.map(([dag, liste]) => (
              <section key={dag} className="@container space-y-2">
                <h2 className="text-sm font-semibold text-muted">{dagNavn(dag)}</h2>
                <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
                  {liste.map((t) => (
                    <li key={t.id}>
                      <button
                        type="button"
                        onClick={() => setValgt(t.id === valgtId ? null : t.id)}
                        className={"flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left hover:bg-raised " + (t.id === valgtId ? "bg-raised" : "")}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-semibold">
                            {t.user_name}
                            <span className="font-normal text-muted"> · {t.route_name ?? "Uten rute"}</span>
                          </div>
                          <div className="tall truncate text-sm text-muted">
                            {t.ended_at ? `${klokke(t.started_at)}–${klokke(t.ended_at)}` : `Startet ${klokke(t.started_at)}`} · {varighet(t.started_at, t.ended_at)}
                            {t.distance_m != null && ` · ${visKjort(t.distance_m)}`}
                          </div>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-x-3 @2xl:flex-row @2xl:items-center">
                          {!t.ended_at && <Badge tone="info">Pågår</Badge>}
                          {t.to_check > 0 && <Badge tone="warn">Bør sjekkes</Badge>}
                          {t.missing_m > 0 && <Badge tone="warn">GPS mangler {visKjort(t.missing_m)}</Badge>}
                          {t.total > 0 && (
                            <span className="tall text-right text-sm text-muted">
                              {t.visited < t.total ? `${t.visited} av ${t.total} steder` : `${t.total} ${t.total === 1 ? "sted" : "steder"}`}
                            </span>
                          )}
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
        {valgtId && (
          <div ref={detaljRef} className="min-w-0 flex-[1_1_420px] rounded-card bg-surface p-5 lg:max-w-2xl">
            <TurDetalj key={valgtId} id={valgtId} sted={sted} lukk={() => setValgt(null)} />
          </div>
        )}
      </div>
    </div>
  );
}

const stoppTone = { ferdig: "ok", besokt: "ok", hoppet_over: "warn", venter: "neutral" } as const;
const stoppTekst = { ferdig: "Ferdig", besokt: "Besøkt", hoppet_over: "Hoppet over", venter: "Ikke besøkt" } as const;

function TurDetalj({ id, sted, lukk }: { id: string; sted: string; lukk: () => void }) {
  const { leder } = useRolle();
  const tur = useQuery(turQuery(id));
  const spor = useQuery(heltSporQuery(id));
  const geometri = spor.data?.geometry as Geometry | null | undefined;
  const sporData = useMemo(
    () => ({ type: "FeatureCollection" as const, features: geometri ? [{ type: "Feature" as const, properties: {}, geometry: geometri }] : [] }),
    [geometri],
  );
  const qc = useQueryClient();
  const avslutt = useMutation({
    meta: { melding: "Turen er avsluttet" },
    mutationFn: () => avsluttTur(id, new Date().toISOString()),
    onSuccess: () => void qc.invalidateQueries(),
  });
  // Stedet rapporten åpnes på, tom for ingen bestemt. Null: lukket.
  const [rapport, setRapport] = useState<string | null>(null);
  const t = tur.data;
  const omfang = useMemo(
    () =>
      t && spor.isFetched
        ? avgrensning([geometri, ...t.stops.map((s) => ({ type: "Point", coordinates: [s.lon, s.lat] }) as Geometry)])
        : null,
    [t, geometri, spor.isFetched],
  );

  if (tur.error) return <ErrorText>{tur.error.message}</ErrorText>;
  if (!t) return <Laster ramme={false} />;
  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold">
            {t.user_name} · {t.route_name ?? "Uten rute"}
          </h2>
          <p className="tall text-sm text-muted">
            {dagNavn(iso(new Date(t.started_at)))} {klokke(t.started_at)}–{t.ended_at ? klokke(t.ended_at) : "pågår"} · {varighet(t.started_at, t.ended_at)}
          </p>
        </div>
        <button type="button" aria-label="Lukk" onClick={lukk} className="grid size-12 shrink-0 place-items-center rounded-control text-muted hover:bg-raised">
          <Ikon navn="fjern" />
        </button>
      </div>
      <Kart className="h-80 overflow-hidden rounded-card" avgrens={omfang} sok={false}>
        <GeoJsonLag id="turspor" data={sporData} lag={sporLag("turspor")} />
        {t.stops.map((s, i) => (
          <Markor key={s.site_id} lon={s.lon} lat={s.lat}>
            <span
              title={s.name}
              className={
                "tall grid size-7 place-items-center rounded-full border-2 border-on-action text-sm font-semibold " +
                (s.status === "ferdig" || s.status === "besokt" ? "bg-ok-bg text-ok" : s.status === "hoppet_over" ? "bg-warn-bg text-warn" : "bg-surface text-muted")
              }
            >
              {i + 1}
            </span>
          </Markor>
        ))}
        <BildeMerker tur={t} />
      </Kart>
      {!!spor.data?.gaps.length && (
        <p className="rounded-card bg-warn-bg p-4 text-sm">
          GPS mangler {spor.data.gaps.map((h) => `${klokke(h.from)}–${klokke(h.to)}`).join(", ")}. Streken i kartet er rett der, ikke kjørt vei.
        </p>
      )}
      {t.stops.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {leder && (
            <SecondaryButton type="button" onClick={() => setRapport(sted)}>
              <Ikon navn="dokument" />
              Turrapport
            </SecondaryButton>
          )}
          <TextButton
            onClick={() =>
              lagreFil(new Blob([turSomCsv(t)], { type: "text/csv;charset=utf-8" }), `tur-${iso(new Date(t.started_at))}-${t.user_name}.csv`.replaceAll(" ", "-"))
            }
          >
            Regneark
          </TextButton>
        </div>
      )}
      {!t.ended_at && (
        <div className="flex items-center justify-between gap-3 rounded-card bg-warn-bg p-4">
          <p className="text-sm">Turen er ikke avsluttet. Er den glemt, kan du avslutte den her.</p>
          <SecondaryButton type="button" disabled={avslutt.isPending} onClick={() => avslutt.mutate()}>
            Avslutt turen
          </SecondaryButton>
        </div>
      )}
      {spor.isFetched && !geometri && <p className="text-sm text-muted">Sporet finnes ikke lenger (GPS slettes etter 90 dager) eller ble aldri sendt inn.</p>}
      <TurBilder tur={t} />
      {rapport !== null && <Turrapport tur={t} sted={rapport} lukk={() => setRapport(null)} />}
      <Stopp tur={t} rapport={setRapport} />
    </div>
  );
}

/** Hva som ikke stemmer mellom GPS-en og markeringen. GPS-en kan også ta feil, så teksten legger ikke skylden på noen. */
export const sjekkTekst = {
  ikke_sett: "Markert ferdig, men GPS-en så ikke bilen her. Kanskje ligger stedet feil i kartet, eller jobben ble gjort uten bilen.",
  ikke_markert: "Bilen sto her, men stedet er ikke markert. Kanskje ble det glemt.",
  gps_mangler: "Markert ferdig. GPS-en var borte en stund, så sporet kan ikke vise om bilen var her.",
} as const;

function Stopp({ tur, rapport }: { tur: Tur; rapport: (sted: string) => void }) {
  const { leder } = useRolle();
  if (tur.stops.length === 0) return <Empty>Turen hadde ingen steder.</Empty>;
  return (
    <ol className="divide-y divide-line overflow-hidden rounded-card">
      {tur.stops.map((s, i) => (
        <li key={s.site_id} className="flex min-h-12 items-start gap-3 px-4 py-2.5">
          <span className="tall w-6 shrink-0 pt-0.5 text-right text-sm text-muted">{i + 1}</span>
          <div className="min-w-0 flex-1">
            <div className="font-semibold">{s.name}</div>
            <div className="line-clamp-2 text-sm text-muted">
              {[stedTypeNavn(s.kind), s.address, ...s.activities.map((a) => aktivitetNavn[a])].filter(Boolean).join(" · ")}
            </div>
            {s.check && <p className="mt-1 text-sm">{sjekkTekst[s.check]}</p>}
            {leder && s.check && s.check !== "gps_mangler" && <Svar turId={tur.id} stopp={s} />}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <Badge tone={stoppTone[s.status]}>{stoppTekst[s.status]}</Badge>
            {s.check && s.check !== "gps_mangler" && <Badge tone="warn">Bør sjekkes</Badge>}
            {s.resolved && <span className="text-xs text-muted">Avklart av leder</span>}
            {s.skip_reason && <span className="text-xs text-muted">{grunnNavn[s.skip_reason]}</span>}
            {s.arrived_at && (
              <span className="tall text-xs text-muted">
                {klokke(s.arrived_at)}
                {s.left_at && s.left_at !== s.arrived_at && `–${klokke(s.left_at)}`}
              </span>
            )}
          </div>
          {leder && (
            <button
              type="button"
              aria-label={`Rapport for ${s.name}`}
              title="Rapport til kunden"
              onClick={() => rapport(s.site_id)}
              className="-mr-2 grid size-12 shrink-0 place-items-center rounded-control text-muted hover:bg-raised hover:text-text"
            >
              <Ikon navn="dokument" />
            </button>
          )}
        </li>
      ))}
    </ol>
  );
}

/** «Ble det kjørt?» rett på stedet, så lederen slipper å gå til Hjem for å svare. */
function Svar({ turId, stopp }: { turId: string; stopp: Tur["stops"][number] }) {
  const { feil, knapper } = useAvklar(turId, stopp);
  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">Ble det kjørt?</span>
        {knapper}
      </div>
      <ErrorText>{feil}</ErrorText>
    </div>
  );
}
