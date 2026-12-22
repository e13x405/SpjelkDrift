// Listene ved siden av kartet i Live: turene som pågår, rutene som ikke er startet og turene som er ferdige.
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Ikon } from "../../ikoner";
import { hvor, igjen, varsel, visMinutter } from "../../lib/live";
import { aktivitetNavn, grunnNavn, klokke } from "../../lib/tekst";
import type { LiveTur, Rute, TurOppsummering } from "../../lib/typer";
import { Empty } from "../../ui";

export function initialer(navn: string) {
  const d = navn.trim().split(/\s+/);
  return ((d[0]?.[0] ?? "") + (d.length > 1 ? (d[d.length - 1][0] ?? "") : "")).toUpperCase();
}

const prikk = { ok: "bg-ok", warn: "bg-warn", crit: "bg-crit" } as const;
const varselTekst = { warn: "text-warn", crit: "text-crit" } as const;

/** Én sjåfør. Trykk åpner stedene på ruta og zoomer kartet. */
export function TurRad({ tur, hjelper, valgt, onVelg }: { tur: LiveTur; hjelper?: string; valgt: boolean; onVelg: () => void }) {
  const v = varsel(tur);
  const rest = igjen(tur);
  const andel = tur.total > 0 ? (tur.total - rest) / tur.total : 0;
  return (
    <li>
      <button type="button" onClick={onVelg} aria-expanded={valgt} className="block w-full px-4 py-3.5 text-left hover:bg-raised">
        <span className="flex items-start gap-3">
          <span className="relative shrink-0">
            {/* Profilbilde kommer når brukerne kan laste opp bilde; til da vises initialer. */}
            <span aria-hidden className="grid size-11 place-items-center rounded-full bg-line font-semibold">
              {initialer(tur.user_name)}
            </span>
            <span aria-hidden className={"absolute -right-0.5 -bottom-0.5 size-3.5 rounded-full border-2 border-surface " + prikk[v?.tone ?? "ok"]} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-3">
              <span className="truncate font-semibold">{tur.user_name}</span>
              {tur.total > 0 && <span className="tall shrink-0 text-sm font-semibold">{rest === 0 ? "Ferdig" : `${rest} igjen`}</span>}
            </span>
            <span className="flex items-baseline justify-between gap-3 text-sm text-muted">
              <span className="truncate">
                {hjelper ? `Hjelper ${hjelper.split(" ")[0]}` : (tur.route_name ?? "Uten rute")}
                {tur.activity && tur.activity !== "broyting" && ` · ${aktivitetNavn[tur.activity]}`}
              </span>
              {tur.expected_end && <span className="tall shrink-0">ferdig ca. {klokke(tur.expected_end)}</span>}
            </span>
            <span className="block truncate text-sm">{hvor(tur)}</span>
            {v && <span className={"tall block text-sm font-semibold " + varselTekst[v.tone]}>{v.tekst}</span>}
          </span>
        </span>
        {tur.total > 0 && (
          <span
            className="mt-3 block h-1.5 overflow-hidden rounded-full bg-line"
            role="progressbar"
            aria-label="Steder kjørt"
            aria-valuenow={Math.round(andel * 100)}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <span className="block h-full rounded-full bg-ok" style={{ width: `${andel * 100}%` }} />
          </span>
        )}
      </button>
      {valgt && <Stedene tur={tur} />}
    </li>
  );
}

function Stedene({ tur }: { tur: LiveTur }) {
  return (
    <div className="px-4 pt-3 pb-2">
      <p className="tall text-sm text-muted">
        Startet {klokke(tur.started_at)}
        {tur.typical_minutes != null ? ` · tar vanligvis ${visMinutter(tur.typical_minutes)}` : tur.route_id && !tur.helps_trip_id ? " · for få turer til å vite vanlig tid" : ""}
      </p>
      {tur.stops.length > 0 && (
        <ol className="mt-2 max-h-80 overflow-y-auto">
          {tur.stops.map((s) => {
            const kjort = !s.here && (s.status === "ferdig" || s.status === "besokt");
            return (
              <li key={s.site_id} className="flex min-h-9 items-center gap-3 text-sm">
                <span
                  aria-hidden
                  className={
                    "grid size-5 shrink-0 place-items-center rounded-full " +
                    (kjort ? "bg-ok text-bg" : s.here ? "border-[5px] border-action bg-bg" : s.status === "hoppet_over" ? "bg-warn-bg text-warn" : "border-2 border-muted/40")
                  }
                >
                  {kjort && <Ikon navn="sjekk" className="size-3.5" />}
                  {s.status === "hoppet_over" && <Ikon navn="fjern" className="size-3" />}
                </span>
                <span className={"min-w-0 flex-1 truncate " + (kjort || s.status === "hoppet_over" ? "text-muted" : "font-medium")}>{s.name}</span>
                {/* Gjenstående steder trenger ingen tekst: den tomme ringen sier det. */}
                <span className="shrink-0 text-muted">
                  {s.here ? "Er her nå" : s.status === "hoppet_over" ? (s.skip_reason ? grunnNavn[s.skip_reason] : "Hoppet over") : kjort ? <span className="sr-only">Kjørt</span> : <span className="sr-only">Gjenstår</span>}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      <Link to="/turlogg" search={{ id: tur.trip_id }} className="flex min-h-12 items-center text-sm font-semibold text-link hover:underline">
        Åpne turen med tider
      </Link>
    </div>
  );
}

function Gruppe({ tittel, children }: { tittel: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="px-4 text-sm font-semibold text-muted">{tittel}</h2>
      <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">{children}</ul>
    </section>
  );
}

const radKlasse = "flex min-h-14 items-center gap-3 px-4 py-2.5 hover:bg-raised";

/** Rutene ingen har begynt på de siste 12 timene, med den som er satt opp i dag. */
export function IkkeStartet({ ruter }: { ruter: Rute[] }) {
  if (ruter.length === 0) return null;
  return (
    <Gruppe tittel="Ikke startet siste 12 timer">
      {ruter.map((r) => (
        <li key={r.id}>
          <Link to="/ruter" className={radKlasse}>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{r.name}</span>
              <span className="block truncate text-sm text-muted">{r.assignment_for_date?.user_name ?? "Ingen sjåfør satt opp"}</span>
            </span>
            <span className="tall shrink-0 text-sm text-muted">
              {r.site_ids.length} {r.site_ids.length === 1 ? "sted" : "steder"}
            </span>
          </Link>
        </li>
      ))}
    </Gruppe>
  );
}

function FerdigRad({ tur }: { tur: TurOppsummering }) {
  return (
    <li>
      <Link to="/turlogg" search={{ id: tur.id }} className={radKlasse}>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{tur.route_name ?? "Uten rute"}</span>
          <span className="block truncate text-sm text-muted">{tur.user_name}</span>
        </span>
        <span className="tall shrink-0 text-right text-sm text-muted">
          <span className="block">
            {klokke(tur.started_at)}–{tur.ended_at ? klokke(tur.ended_at) : "pågår"}
          </span>
          {tur.total > 0 && (
            <span className="block">
              {tur.visited} av {tur.total} steder
            </span>
          )}
        </span>
      </Link>
    </li>
  );
}

export function FerdigeTurer({ turer }: { turer: TurOppsummering[] }) {
  if (turer.length === 0) return null;
  return (
    <Gruppe tittel="Ferdig siste 12 timer">
      {turer.map((t) => (
        <FerdigRad key={t.id} tur={t} />
      ))}
    </Gruppe>
  );
}

/** Når ingen kjører er neste spørsmål «hva ble gjort i natt?». */
export function IngenUte({ siste }: { siste: TurOppsummering[] }) {
  return (
    <>
      <div className="overflow-hidden rounded-card bg-surface">
        <Empty>Ingen er ute akkurat nå.</Empty>
        <Link to="/turlogg" className="flex min-h-12 items-center border-t border-line px-4 font-semibold text-link hover:bg-raised">
          Åpne turloggen
        </Link>
      </div>
      {siste.length > 0 && (
        <Gruppe tittel="Siden i går">
          {siste.map((t) => (
            <FerdigRad key={t.id} tur={t} />
          ))}
        </Gruppe>
      )}
    </>
  );
}
