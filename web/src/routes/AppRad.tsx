// Raden med apper: fast til venstre på store skjermer, som fanelinje nederst på telefon. Hver app åpner der
// du sist var i den. Tannhjulet (Innstillinger) og deg selv står nederst.
import { Link } from "@tanstack/react-router";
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
        <Link to="/" aria-label="SpjelkDrift, til Hjem" className="mb-3 grid size-12 place-items-center rounded-control hover:bg-raised">
          <img src="/favicon.svg" alt="" className="size-9" />
        </Link>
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

/** Deg selv: profilbildet går til Min konto, «Logg ut» står tydelig ved siden av. */
export function Meg({ navn, loggUt, kompakt }: { navn: string; bedrift?: string; loggUt: () => void; kompakt?: boolean }) {
  const initialer = navn
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((d) => d[0]?.toUpperCase())
    .join("");
  return (
    <div className={kompakt ? "flex items-center" : "flex flex-col items-center gap-1"}>
      <Link
        to="/innstillinger/konto"
        aria-label={`${navn}, Min konto`}
        title="Min konto"
        className="grid size-12 place-items-center rounded-full bg-raised text-sm font-semibold hover:bg-line"
      >
        {initialer}
      </Link>
      {!kompakt && (
        <button
          onClick={loggUt}
          className="flex min-h-12 w-[72px] flex-col items-center justify-center gap-0.5 rounded-control text-xs text-muted hover:bg-raised hover:text-text"
        >
          <Ikon navn="loggut" />
          Logg ut
        </button>
      )}
    </div>
  );
}
