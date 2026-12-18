// Toppmenyen i hver app: appens navn til venstre, appens valg i en rolig kapsel midt på, søk og varsler til
// høyre. Dekker et valg flere sider som ennå ikke er slått sammen, vises de som små valg under.
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import type { Aktiv } from "../navigasjon";

export function Toppmeny({ aktiv, hoyre }: { aktiv: Aktiv | null; hoyre: ReactNode }) {
  const app = aktiv?.app;
  const flereSider = aktiv && aktiv.valg.sider.length > 1 ? aktiv.valg.sider : [];
  return (
    <header className="shrink-0 border-b border-line bg-bg">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-6 md:grid md:grid-cols-[1fr_auto_1fr] lg:px-10">
        <div className="min-w-0 flex-1 truncate text-xl font-semibold">{app?.navn}</div>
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
      {flereSider.length > 0 && (
        <nav aria-label={aktiv!.valg.navn} className="flex gap-2 overflow-x-auto px-4 pb-3 sm:px-6 lg:px-10">
          {flereSider.map((s) => {
            const valgt = s === aktiv!.side;
            return (
              <Link
                key={s.til}
                to={s.til}
                aria-current={valgt ? "page" : undefined}
                className={
                  "flex min-h-12 items-center rounded-control border px-4 text-[15px] whitespace-nowrap " +
                  (valgt ? "border-link bg-accent-bg font-medium text-link" : "border-line bg-surface text-muted hover:text-text")
                }
              >
                {s.navn}
              </Link>
            );
          })}
        </nav>
      )}
    </header>
  );
}
