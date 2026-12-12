import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useNavigate, type LinkProps } from "@tanstack/react-router";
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
  const isAdmin = org.data?.role === "administrator" && !support;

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
      <div className="flex min-h-0 flex-1">
        <nav className="flex w-60 shrink-0 flex-col gap-1 overflow-y-auto border-r border-line bg-surface p-4">
          <div className="mb-4 px-2">
            <img src="/ordmerke-lys.svg" alt="SpjelkDrift" className="h-8 dark:hidden" />
            <img src="/ordmerke-mork.svg" alt="SpjelkDrift" className="hidden h-8 dark:block" />
            <div className="mt-3 truncate text-sm font-semibold">{org.data?.name}</div>
            <div className="truncate text-sm text-muted">{me.user.name}</div>
          </div>
          {me.platform_admin && (
            <NavLink to="/plattform" ikon="rapport">
              Driftsdashbord
            </NavLink>
          )}
          {orgId && (
            <NavLink to="/" ikon="oversikt" exact>
              Oversikt
            </NavLink>
          )}
          {orgId && (
            <>
              <NavLink to="/oppgaver" ikon="oppgave">
                Oppgaver
              </NavLink>
              <NavLink to="/avvik" ikon="avvik">
                Avvik
              </NavLink>
              <NavLink to="/arshjul" ikon="arshjul">
                Årshjul
              </NavLink>
            </>
          )}
          {timer && (
            <NavLink to="/timer" ikon="klokke">
              Timer
            </NavLink>
          )}
          {sesongdrift && (
            <>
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
          {orgId && (
            <>
              <NavLink to="/objekter" ikon="objekt">
                Objekter
              </NavLink>
              <NavLink to="/sjekklister" ikon="sjekkliste">
                Sjekklister
              </NavLink>
            </>
          )}
          {/* Andre moduler får lenker når de bygges. */}
          {enabled
            .filter((m) => !["sesongdrift", "timer", "feilmelding"].includes(m.module))
            .map((m) => (
              <span key={m.module} className="rounded-control px-3 py-2.5 text-muted">
                {m.name}
              </span>
            ))}
          <div className="mt-auto flex flex-col gap-1 pt-4">
            {(isAdmin || org.data?.role === "driftsleder") && (
              <NavLink to="/innstillinger/bedrift" ikon="bygg">
                Bedriften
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
            <button onClick={logout} className="min-h-12 rounded-control px-3 text-left text-muted hover:bg-raised">
              Logg ut
            </button>
          </div>
        </nav>
        <main className="min-w-0 flex-1 overflow-y-auto p-6 lg:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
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
