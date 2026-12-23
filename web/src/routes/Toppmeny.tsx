// Toppmenyen i hver app: appens navn til venstre, appens valg i en rolig kapsel midt på, søk og varsler til
// høyre. Valg som dekker flere sider (Saker = Oppgaver, Avvik, Hendelser) viser sidene som filterknapper i
// sidens egen tittellinje, se SideFilter.
import { Link } from "@tanstack/react-router";
import { createContext, useContext, type ReactNode } from "react";
import type { Aktiv } from "../navigasjon";
import { Skjaer } from "../Skjaer";

export const AktivContext = createContext<Aktiv | null>(null);

/** Filterknapper i tittellinjen når valget dekker flere sider: Oppgaver · Avvik · Hendelser. */
export function SideFilter() {
  const aktiv = useContext(AktivContext);
  if (!aktiv || aktiv.valg.sider.length < 2) return null;
  return (
    <nav aria-label={aktiv.valg.navn} className="flex flex-wrap gap-2">
      {aktiv.valg.sider.map((s) => {
        const valgt = s === aktiv.side;
        return (
          <Link
            key={s.til}
            to={s.til}
            aria-current={valgt ? "page" : undefined}
            className={
              "flex min-h-12 items-center rounded-control border px-4 text-[15px] whitespace-nowrap " +
              (valgt ? "border-text bg-text font-medium text-bg" : "border-line bg-bg text-muted hover:bg-raised hover:text-text")
            }
          >
            {s.navn}
          </Link>
        );
      })}
    </nav>
  );
}

export function Toppmeny({ aktiv, hoyre }: { aktiv: Aktiv | null; hoyre: ReactNode }) {
  const app = aktiv?.app;
  return (
    <header className="shrink-0 border-b border-line bg-bg">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-6 md:grid md:grid-cols-[1fr_auto_1fr] lg:px-10">
        <div className="flex min-w-0 flex-1 items-center gap-2 md:self-stretch lg:gap-5">
          <Link to="/" aria-label="SpjelkDrift, til Hjem" className="grid size-12 shrink-0 place-items-center rounded-control hover:bg-raised md:hidden">
            <img src="/favicon.svg" alt="" className="size-8" />
          </Link>
          <img src="/ordmerke-lys.svg" alt="" className="hidden h-10 shrink-0 lg:block dark:hidden" />
          <img src="/ordmerke-mork.svg" alt="" className="hidden h-10 shrink-0 dark:lg:block" />
          <div className="relative flex min-w-0 items-center text-xl font-semibold md:self-stretch">
            <span className="truncate">{app?.navn}</span>
            {/* Skjæret bryter streken under menyen og peker på appen du er i. */}
            {app && (
              <span className="absolute -bottom-[15px] left-1/2 hidden -translate-x-1/2 bg-bg px-1 text-action md:block">
                <Skjaer className="w-8" />
              </span>
            )}
          </div>
        </div>
        <div className="order-last w-full overflow-x-auto md:order-none md:w-auto">
          {app && app.valg.length > 1 && (
            <nav aria-label={app.navn} className="inline-flex gap-0.5 rounded-control border border-line bg-surface p-0.5">
              {app.valg.map((v) => {
                const valgt = v === aktiv?.valg;
                return (
                  <Link
                    key={v.navn}
                    to={v.sider[0].til}
                    aria-current={valgt ? "page" : undefined}
                    className={
                      "flex min-h-12 items-center rounded-control px-4 text-[15px] whitespace-nowrap " +
                      (valgt ? "bg-accent-bg font-semibold text-link" : "text-muted hover:bg-raised hover:text-text")
                    }
                  >
                    {v.navn}
                  </Link>
                );
              })}
            </nav>
          )}
        </div>
        <div className="flex items-center justify-end gap-2">{hoyre}</div>
      </div>
    </header>
  );
}
