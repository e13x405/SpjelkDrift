// Kortene på Hjem som hører til Sesong: Live, siste natt, må ryddes og nattens ruter.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { liveQuery, ruterDatoQuery, stederQuery, turloggQuery } from "../../lib/drift";
import { isoDato, plussDager } from "../../lib/timer";
import { Progress } from "../../ui";

const GLEMT_TIMER = 12;

function Kort({ tittel, til, lenke, children }: { tittel: string; til?: string; lenke?: string; children: ReactNode }) {
  return (
    <div className="h-full rounded-card bg-surface p-6">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">{tittel}</h2>
        {til && lenke && (
          <Link to={til} className="text-sm text-link hover:underline">
            {lenke} ›
          </Link>
        )}
      </div>
      {children}
    </div>
  );
}

const Tall = ({ n, ord }: { n: number; ord: string }) => (
  <div className="flex items-baseline gap-2">
    <span className="tall text-4xl font-semibold leading-none">{n}</span>
    <span className="text-muted">{ord}</span>
  </div>
);

export function LiveKort() {
  const live = useQuery(liveQuery);
  const turer = live.data ?? [];
  const ferdig = turer.reduce((s, t) => s + t.done, 0);
  const totalt = turer.reduce((s, t) => s + t.total, 0);
  return (
    <Kort tittel="Live" til="/live" lenke="Se kartet">
      <Tall n={turer.length} ord={turer.length === 1 ? "tur i gang" : "turer i gang"} />
      <p className="mt-2 min-h-5 text-sm text-muted">{turer.map((t) => t.user_name.split(" ")[0]).join(" · ") || "Ingen sjåfører ute"}</p>
      {totalt > 0 && (
        <div className="mt-3 flex items-center gap-3">
          <Progress verdi={ferdig / totalt} />
          <span className="tall text-sm text-muted">
            {ferdig} av {totalt} steder
          </span>
        </div>
      )}
    </Kort>
  );
}

export function SisteNattKort() {
  const i = new Date();
  const fra = isoDato(plussDager(i, -1));
  const turer = useQuery(turloggQuery(fra, isoDato(i)));
  // Turer som startet etter kl. 12 i går.
  const grense = new Date(plussDager(i, -1).setHours(12, 0, 0, 0)).getTime();
  const nyeste = (turer.data ?? []).filter((t) => new Date(t.started_at).getTime() >= grense);
  const steder = nyeste.reduce((s, t) => s + t.visited, 0);
  return (
    <Kort tittel="Siste natt" til="/turlogg" lenke="Turlogg">
      <Tall n={nyeste.length} ord={nyeste.length === 1 ? "tur" : "turer"} />
      <p className="mt-2 text-sm text-muted">{steder} steder besøkt</p>
    </Kort>
  );
}

/** Glemte turer og steder som ikke hører til noen kunde. */
export function OppfolgingKort() {
  const live = useQuery(liveQuery);
  const steder = useQuery(stederQuery);
  const grense = Date.now() - GLEMT_TIMER * 3600_000;
  const glemte = (live.data ?? []).filter((t) => new Date(t.started_at).getTime() < grense);
  const utenKunde = (steder.data ?? []).filter((s) => !s.customer_id).length;
  const rader = [
    ...glemte.map((t) => ({ til: "/turlogg", search: undefined, tekst: `Glemt tur: ${t.user_name.split(" ")[0]} på ${t.route_name ?? "tur uten rute"}`, handling: "Avslutt" })),
    ...(utenKunde > 0 ? [{ til: "/kunder", search: { vis: "uten-kunde" as const }, tekst: `${utenKunde} ${utenKunde === 1 ? "sted" : "steder"} uten kunde`, handling: "Koble" }] : []),
  ];
  return (
    <Kort tittel="Må ryddes">
      {rader.length === 0 ? (
        <p className="text-muted">Alt er ryddig.</p>
      ) : (
        <ul>
          {rader.map((r) => (
            <li key={r.tekst} className="flex min-h-12 items-center justify-between gap-3 border-t border-line first:border-t-0">
              <span>{r.tekst}</span>
              <Link to={r.til} search={r.search} className="shrink-0 text-link hover:underline">
                {r.handling} ›
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Kort>
  );
}

/** Rutene i natt: hvem som kjører, og hvor langt de er kommet. */
export function NattKort() {
  const ruter = useQuery(ruterDatoQuery(isoDato(new Date())));
  const live = useQuery(liveQuery);
  const liste = (ruter.data ?? []).filter((r) => !r.archived);
  return (
    <Kort tittel="Nattens ruter" til="/ruter" lenke="Alle ruter">
      {liste.length === 0 ? (
        <p className="text-muted">Ingen ruter ennå.</p>
      ) : (
        <ul>
          {liste.map((r) => {
            const tur = (live.data ?? []).find((t) => t.route_id === r.id);
            const kjorer = r.assignment_for_date ?? r.assignment;
            return (
              <li key={r.id}>
                <Link to="/ruter" search={{ rute: r.id }} className="flex min-h-14 items-center justify-between gap-4 border-t border-line py-2 first:border-t-0 hover:bg-raised">
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{r.name}</span>
                    <span className="block truncate text-sm text-muted">
                      {[kjorer.user_name, kjorer.equipment_name, `${r.site_ids.length} steder`].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  {tur ? (
                    <span className="flex shrink-0 items-center gap-3">
                      <Progress verdi={tur.total > 0 ? tur.done / tur.total : 0} />
                      <span className="tall text-sm text-muted">
                        {tur.done}/{tur.total}
                      </span>
                    </span>
                  ) : !kjorer.user_id ? (
                    <span className="shrink-0 text-sm font-semibold text-crit">Mangler sjåfør</span>
                  ) : (
                    <span className="shrink-0 text-sm text-muted">Ikke startet</span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Kort>
  );
}
