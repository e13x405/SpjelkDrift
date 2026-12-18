// Raden med apper: fast til venstre på store skjermer, som fanelinje nederst på telefon. Hver app åpner der
// du sist var i den. Tannhjulet (Innstillinger) og deg selv står nederst.
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Ikon, type IkonNavn } from "../ikoner";
import type { App } from "../navigasjon";

const sistNokkel = (id: string) => `sd-app-sist-${id}`;

/** Husker siste side i appen, så appen åpner der man slapp. */
export function huskSist(app: App, sti: string) {
  try {
    localStorage.setItem(sistNokkel(app.id), sti);
  } catch {
    // Privat modus o.l.: da åpner appen på første valg.
  }
}

function startside(app: App): string {
  const forste = app.valg[0].sider[0].til;
  try {
    const sist = localStorage.getItem(sistNokkel(app.id));
    const gyldig = sist && app.valg.some((v) => v.sider.some((s) => (s.exact ? sist === s.til : sist === s.til || sist.startsWith(s.til + "/"))));
    return gyldig ? sist : forste;
  } catch {
    return forste;
  }
}

function AppLenke({ app, aktiv, smal }: { app: App; aktiv: boolean; smal?: boolean }) {
  return (
    <Link
      to={startside(app)}
      aria-current={aktiv ? "page" : undefined}
      className={
        "flex flex-col items-center justify-center gap-1 rounded-control text-center text-xs leading-tight " +
        (smal ? "min-h-14 flex-1 px-1 py-1.5 " : "min-h-14 w-[72px] px-1 py-2 ") +
        (aktiv ? "bg-accent-bg font-semibold text-link" : "text-muted hover:bg-raised hover:text-text")
      }
    >
      <Ikon navn={app.ikon} />
      <span>{app.navn}</span>
    </Link>
  );
}

export function AppRad({
  apper,
  aktivId,
  ekstra,
  meg,
}: {
  apper: App[];
  aktivId?: string;
  ekstra?: { til: string; navn: string; ikon: IkonNavn } | null;
  meg: React.ReactNode;
}) {
  const vanlige = apper.filter((a) => !a.nederst);
  const nederst = apper.filter((a) => a.nederst);
  const delStart = vanlige.findIndex((a) => a.id === "steder");
  return (
    <>
      <nav aria-label="Apper" className="hidden w-[88px] shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-line bg-surface py-4 md:flex">
        <img src="/favicon.svg" alt="SpjelkDrift" className="mb-3 size-9" />
        {vanlige.map((a, i) => (
          <div key={a.id} className="flex flex-col items-center">
            {i === delStart && i > 0 && <span className="my-2 h-px w-10 bg-line" aria-hidden />}
            <AppLenke app={a} aktiv={a.id === aktivId} />
          </div>
        ))}
        {ekstra && (
          <Link
            to={ekstra.til}
            className="mt-2 flex min-h-14 w-[72px] flex-col items-center justify-center gap-1 rounded-control text-xs text-muted hover:bg-raised hover:text-text"
            activeProps={{ className: "bg-accent-bg !text-link font-semibold" }}
          >
            <Ikon navn={ekstra.ikon} />
            {ekstra.navn}
          </Link>
        )}
        <div className="mt-auto flex flex-col items-center gap-2 pt-4">
          {nederst.map((a) => (
            <AppLenke key={a.id} app={a} aktiv={a.id === aktivId} />
          ))}
          {meg}
        </div>
      </nav>
      <nav aria-label="Apper" className="fixed inset-x-0 bottom-0 z-30 flex gap-0.5 border-t border-line bg-bg px-1 pt-1 pb-[max(env(safe-area-inset-bottom),4px)] md:hidden">
        {vanlige.map((a) => (
          <AppLenke key={a.id} app={a} aktiv={a.id === aktivId} smal />
        ))}
      </nav>
    </>
  );
}

/** Deg selv nederst i raden: navn, bedrift, Min konto og Logg ut. */
export function Meg({ navn, bedrift, loggUt, oppover = true }: { navn: string; bedrift?: string; loggUt: () => void; oppover?: boolean }) {
  const [apen, setApen] = useState(false);
  const boks = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!apen) return;
    const lukk = (e: MouseEvent) => !boks.current?.contains(e.target as Node) && setApen(false);
    document.addEventListener("mousedown", lukk);
    return () => document.removeEventListener("mousedown", lukk);
  }, [apen]);
  const initialer = navn
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((d) => d[0]?.toUpperCase())
    .join("");
  return (
    <div ref={boks} className="relative">
      <button
        onClick={() => setApen((v) => !v)}
        aria-expanded={apen}
        aria-label={`${navn}, meny`}
        className="grid size-12 place-items-center rounded-full bg-raised text-sm font-semibold hover:bg-line"
      >
        {initialer}
      </button>
      {apen && (
        <div
          className={
            "absolute z-40 flex w-64 flex-col rounded-card border border-line bg-bg p-1 " +
            (oppover ? "bottom-0 left-full ml-2" : "top-full right-0 mt-2")
          }
        >
          <div className="px-3 py-2">
            <div className="truncate font-semibold">{navn}</div>
            {bedrift && <div className="truncate text-sm text-muted">{bedrift}</div>}
          </div>
          <Link to="/innstillinger/konto" onClick={() => setApen(false)} className="flex min-h-12 items-center rounded-control px-3 hover:bg-raised">
            Min konto
          </Link>
          <button onClick={loggUt} className="flex min-h-12 items-center rounded-control px-3 text-left hover:bg-raised">
            Logg ut
          </button>
        </div>
      )}
    </div>
  );
}
