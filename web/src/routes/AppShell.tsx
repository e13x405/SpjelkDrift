import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useNavigate, useRouterState, type LinkProps } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Bekreftelser } from "../lib/bekreft";
import { Meldinger } from "../lib/melding";
import { Hurtigsok, type Side } from "../Hurtigsok";
import { Varsler } from "../Varsler";
import { Ikon, type IkonNavn } from "../ikoner";
import { api, orgStore, supportStore } from "../lib/api";
import { orgQuery } from "../lib/queries";
import { appRoute } from "../router";

export function AppShell() {
  const { me, orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const support = me.platform_admin ? supportStore.get() : null;
  // Innholdet blar i <main>, ikke i vinduet, så vi starter øverst selv ved sidebytte.
  const hoved = useRef<HTMLElement>(null);
  const sti = useRouterState({ select: (s) => s.location.pathname });
  useEffect(() => {
    hoved.current?.scrollTo(0, 0);
  }, [sti]);
  // Menyen er en skuff på telefon og fast til venstre på større skjermer.
  const [meny, setMeny] = useState(false);

  async function logout() {
    await api.POST("/api/auth/logout");
    orgStore.clear();
    queryClient.clear();
    navigate({ to: "/logg-inn" });
  }

  function endSupport() {
    supportStore.clear();
    queryClient.removeQueries({ queryKey: ["org"] });
    navigate({ to: "/plattform", reloadDocument: true });
  }

  const enabled = org.data?.modules.filter((m) => m.enabled) ?? [];
  const sesongdrift = enabled.some((m) => m.module === "sesongdrift");
  const timer = enabled.some((m) => m.module === "timer");
  const vedlikehold = enabled.some((m) => m.module === "vedlikehold");
  const brannvern = enabled.some((m) => m.module === "brannvern");
  const hms = enabled.some((m) => m.module === "hms");
  const rapport = enabled.some((m) => m.module === "rapport");
  const isAdmin = org.data?.role === "administrator" && !support;
  const [sokApen, setSokApen] = useState(false);
  const sider: Side[] = [
    ...(orgId
      ? ([
          { til: "/", navn: "Oversikt", ikon: "oversikt" },
          { til: "/oppgaver", navn: "Oppgaver", ikon: "oppgave" },
          { til: "/avvik", navn: "Avvik", ikon: "avvik" },
          { til: "/arshjul", navn: "Årshjul", ikon: "arshjul" },
        ] as const)
      : []),
    ...(rapport ? [{ til: "/rapport", navn: "Nøkkeltall (rapport)", ikon: "rapport" } as const] : []),
    ...(hms ? [{ til: "/hms", navn: "HMS (uønskede hendelser)", ikon: "avvik" } as const] : []),
    ...(brannvern ? [{ til: "/brannvern", navn: "Brannvern", ikon: "brann" } as const] : []),
    ...(vedlikehold ? [{ til: "/vedlikehold", navn: "Vedlikeholdsplan", ikon: "verktoy" } as const] : []),
    ...(timer ? [{ til: "/timer", navn: "Timer", ikon: "klokke" } as const] : []),
    ...(orgId ? [{ til: "/maskiner", navn: "Maskiner og kjøretøy", ikon: "verktoy" } as const] : []),
    ...(sesongdrift
      ? ([
          { til: "/utkall", navn: "Utkall (kall ut sjåfører)", ikon: "bjelle" },
          { til: "/turlogg", navn: "Turlogg (tidligere turer)", ikon: "rute" },
          { til: "/steder", navn: "Steder", ikon: "punkt" },
          { til: "/ruter", navn: "Ruter", ikon: "rute" },
          { til: "/kunder", navn: "Kunder og avtaler", ikon: "kunder" },
          { til: "/fakturagrunnlag", navn: "Fakturagrunnlag", ikon: "rapport" },
        ] as const)
      : []),
    ...(orgId
      ? ([
          { til: "/objekter", navn: "Objekter", ikon: "objekt" },
          { til: "/sjekklister", navn: "Sjekklister", ikon: "sjekkliste" },
        ] as const)
      : []),
    ...(isAdmin || org.data?.role === "driftsleder" ? [{ til: "/innstillinger/bedrift", navn: "Bedriften", ikon: "bygg" } as const] : []),
    ...(isAdmin || org.data?.role === "driftsleder" ? [{ til: "/innstillinger/brukere", navn: "Brukere", ikon: "kunder" } as const] : []),
    ...(isAdmin || org.data?.role === "driftsleder" ? [{ til: "/innstillinger/endringslogg", navn: "Endringslogg", ikon: "klokke" } as const] : []),
    ...(isAdmin ? [{ til: "/innstillinger/moduler", navn: "Moduler", ikon: "innstillinger" } as const] : []),
    { til: "/innstillinger/konto", navn: "Min konto (bytt passord)", ikon: "innstillinger" } as const,
  ];

  return (
    <div className="flex h-full flex-col">
      {support && (
        <div className="flex flex-wrap items-center gap-3 border-b border-line bg-warn-bg px-4 py-2 text-warn">
          <span className="font-medium">
            Support hos {support.orgName}: {support.mode === "endre" ? "endringsmodus" : "bare lesing"}. Alt logges hos
            kunden.
          </span>
          <button onClick={endSupport} className="ml-auto min-h-12 rounded-control px-3 font-medium underline">
            Avslutt support
          </button>
        </div>
      )}
      <div className="flex items-center gap-2 border-b border-line bg-surface px-2 md:hidden">
        <button onClick={() => setMeny(true)} aria-label="Meny" className="grid h-12 w-12 place-items-center rounded-control hover:bg-raised">
          <Ikon navn="meny" />
        </button>
        <img src="/ordmerke-lys.svg" alt="SpjelkDrift" className="h-6 dark:hidden" />
        <img src="/ordmerke-mork.svg" alt="SpjelkDrift" className="hidden h-6 dark:block" />
        <div className="ml-auto">{orgId && <Varsler variant="topp" />}</div>
        <button onClick={() => setSokApen(true)} aria-label="Søk" className="grid h-12 w-12 place-items-center rounded-control hover:bg-raised">
          <Ikon navn="sok" />
        </button>
      </div>
      <Hurtigsok sider={sider} sesongdrift={sesongdrift} apen={sokApen} setApen={setSokApen} />
      <div className="relative flex min-h-0 flex-1">
        {meny && <div className="fixed inset-0 z-30 bg-black/40 md:hidden" onClick={() => setMeny(false)} aria-hidden />}
        <nav
          onClick={(e) => (e.target as HTMLElement).closest("a") && setMeny(false)}
          className={
            "fixed inset-y-0 left-0 z-40 w-72 shrink-0 flex-col gap-1 overflow-y-auto border-r border-line bg-surface p-4 md:static md:flex md:w-60 " +
            (meny ? "flex" : "hidden")
          }
        >
          <div className="mb-4 px-2">
            <img src="/ordmerke-lys.svg" alt="SpjelkDrift" className="h-8 dark:hidden" />
            <img src="/ordmerke-mork.svg" alt="SpjelkDrift" className="hidden h-8 dark:block" />
            <div className="mt-3 truncate text-sm font-semibold">{org.data?.name}</div>
            <Link to="/innstillinger/konto" onClick={() => setMeny(false)} className="block truncate text-sm text-muted hover:text-text hover:underline">
              {me.user.name}
            </Link>
          </div>
          <button
            onClick={() => {
              setMeny(false);
              setSokApen(true);
            }}
            className="mb-2 flex min-h-12 items-center gap-3 rounded-control border border-line px-3 text-left text-muted hover:bg-raised"
          >
            <Ikon navn="sok" />
            <span className="flex-1">Søk</span>
            <kbd className="hidden rounded border border-line px-1.5 text-xs md:inline">{navigator.platform.startsWith("Mac") ? "⌘K" : "Ctrl K"}</kbd>
          </button>
          {orgId && (
            <div className="hidden md:block">
              <Varsler variant="meny" />
            </div>
          )}
          {me.platform_admin && (
            <NavLink to="/plattform" ikon="rapport">
              Driftsdashbord
            </NavLink>
          )}
          {orgId && (
            <>
              <NavLink to="/" ikon="oversikt" exact>
                Oversikt
              </NavLink>
              <NavLink to="/oppgaver" ikon="oppgave">
                Oppgaver
              </NavLink>
              <NavLink to="/avvik" ikon="avvik">
                Avvik
              </NavLink>
              {hms && (
                <NavLink to="/hms" ikon="avvik">
                  HMS
                </NavLink>
              )}
              {rapport && (
                <NavLink to="/rapport" ikon="rapport">
                  Nøkkeltall
                </NavLink>
              )}
              {timer && (
                <NavLink to="/timer" ikon="klokke">
                  Timer
                </NavLink>
              )}
              <NavLink to="/maskiner" ikon="verktoy">
                Maskiner
              </NavLink>
              <Gruppe>Bygg og eiendom</Gruppe>
              <NavLink to="/arshjul" ikon="arshjul">
                Årshjul
              </NavLink>
              {brannvern && (
                <NavLink to="/brannvern" ikon="brann">
                  Brannvern
                </NavLink>
              )}
              {vedlikehold && (
                <NavLink to="/vedlikehold" ikon="verktoy">
                  Vedlikeholdsplan
                </NavLink>
              )}
              <NavLink to="/objekter" ikon="objekt">
                Objekter
              </NavLink>
              <NavLink to="/sjekklister" ikon="sjekkliste">
                Sjekklister
              </NavLink>
            </>
          )}
          {sesongdrift && (
            <>
              <Gruppe>Steder og kunder</Gruppe>
              <NavLink to="/utkall" ikon="bjelle">
                Utkall
              </NavLink>
              <NavLink to="/turlogg" ikon="rute">
                Turlogg
              </NavLink>
              <NavLink to="/steder" ikon="punkt">
                Steder
              </NavLink>
              <NavLink to="/ruter" ikon="rute">
                Ruter
              </NavLink>
              <NavLink to="/kunder" ikon="kunder">
                Kunder og avtaler
              </NavLink>
              <NavLink to="/fakturagrunnlag" ikon="rapport">
                Fakturagrunnlag
              </NavLink>
            </>
          )}
          <div className="mt-auto flex flex-col gap-1 pt-4">
            {(isAdmin || org.data?.role === "driftsleder") && (
              <NavLink to="/innstillinger/bedrift" ikon="bygg">
                Bedriften
              </NavLink>
            )}
            {(isAdmin || org.data?.role === "driftsleder") && (
              <NavLink to="/innstillinger/brukere" ikon="kunder">
                Brukere
              </NavLink>
            )}
            {isAdmin && (
              <NavLink to="/innstillinger/moduler" ikon="innstillinger">
                Moduler
              </NavLink>
            )}
            {isAdmin && (
              <NavLink to="/innstillinger/support" ikon="kunder">
                Support-tilgang
              </NavLink>
            )}
            <NavLink to="/innstillinger/konto" ikon="innstillinger">
              Min konto
            </NavLink>
            <button onClick={logout} className="min-h-12 rounded-control px-3 text-left text-muted hover:bg-raised">
              Logg ut
            </button>
          </div>
        </nav>
        <main ref={hoved} className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          <Outlet />
        </main>
        <Meldinger />
        <Bekreftelser />
      </div>
    </div>
  );
}

function Gruppe({ children }: { children: React.ReactNode }) {
  return <div className="px-3 pt-4 pb-1 text-xs font-semibold tracking-wide text-muted uppercase">{children}</div>;
}

function NavLink({
  to,
  ikon,
  exact,
  children,
}: {
  to: LinkProps["to"];
  ikon: IkonNavn;
  exact?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      to={to}
      className="flex min-h-12 items-center gap-3 rounded-control px-3 font-medium text-muted hover:bg-raised"
      activeProps={{ className: "bg-accent-bg !font-bold !text-text [&_svg]:text-link" }}
      activeOptions={{ exact: !!exact }}
    >
      <Ikon navn={ikon} />
      {children}
    </Link>
  );
}
