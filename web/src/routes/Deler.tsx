// Innstillingsside med deler: en rolig liste til venstre på store skjermer (piller øverst på små) og én del om gangen
// til høyre. Delen huskes i adressen (#sikkerhet), så en lenke eller en oppdatering lander på samme sted.
import { useCallback, useEffect, useState, type ReactNode } from "react";

export interface Del {
  id: string;
  navn: string;
  /** Én linje som sier hva delen er til. Vises under navnet på store skjermer. */
  hjelp?: string;
}

function hash() {
  return decodeURIComponent(window.location.hash.replace(/^#/, ""));
}

/** Den valgte delen, med #-adressen som kilde. Ukjent del gir første. */
export function useDel(deler: Del[]): [string, (id: string) => void] {
  const [id, setId] = useState(hash);
  useEffect(() => {
    const lytt = () => setId(hash());
    window.addEventListener("hashchange", lytt);
    return () => window.removeEventListener("hashchange", lytt);
  }, []);
  const velg = useCallback((ny: string) => {
    window.history.replaceState(null, "", `#${encodeURIComponent(ny)}`);
    setId(ny);
  }, []);
  return [deler.some((d) => d.id === id) ? id : (deler[0]?.id ?? ""), velg];
}

export function Deler({ deler, valgt, onVelg, children }: { deler: Del[]; valgt: string; onVelg: (id: string) => void; children: ReactNode }) {
  return (
    <div className="grid gap-5 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-10">
      <nav aria-label="Deler" className="flex gap-1 overflow-x-auto lg:sticky lg:top-0 lg:flex-col lg:self-start lg:overflow-visible">
        {deler.map((d) => {
          const pa = d.id === valgt;
          return (
            <button
              key={d.id}
              type="button"
              aria-current={pa ? "true" : undefined}
              onClick={() => onVelg(d.id)}
              className={
                "min-h-12 shrink-0 rounded-control px-4 py-2 text-left whitespace-nowrap lg:whitespace-normal " +
                (pa ? "bg-accent-bg font-semibold text-link" : "text-muted hover:bg-raised hover:text-text")
              }
            >
              <span className="block text-[15px]">{d.navn}</span>
              {d.hjelp && <span className="hidden text-[13px] font-normal text-muted lg:block">{d.hjelp}</span>}
            </button>
          );
        })}
      </nav>
      <div className="min-w-0 max-w-4xl space-y-5">{children}</div>
    </div>
  );
}

/** Kort med tittel og forklaring over innholdet, i samme rolige stil på alle innstillinger. */
export function DelKort({ tittel, tekst, children }: { tittel: string; tekst?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-card bg-surface p-6">
      <h2 className="text-lg font-semibold">{tittel}</h2>
      {tekst && <p className="mt-1 mb-4 text-sm text-muted">{tekst}</p>}
      {!tekst && <div className="mb-3" />}
      {children}
    </section>
  );
}
