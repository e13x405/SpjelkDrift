import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useNavigate } from "@tanstack/react-router";
import { api, orgStore, supportStore } from "../lib/api";
import { orgQuery } from "../lib/queries";
import { appRoute } from "../router";

type NavTo = "/" | "/innstillinger/moduler" | "/innstillinger/support" | "/plattform";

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
  const isAdmin = org.data?.role === "administrator" && !support;

  return (
    <div className="flex min-h-full flex-col">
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
      <div className="flex flex-1">
        <nav className="flex w-60 shrink-0 flex-col gap-1 border-r border-line bg-surface p-4">
          <div className="mb-4">
            <div className="font-semibold">{org.data?.name ?? "SpjelkDrift"}</div>
            <div className="text-sm text-muted">{me.user.name}</div>
          </div>
          {me.platform_admin && <NavLink to="/plattform">Driftsdashbord</NavLink>}
          {orgId && <NavLink to="/">Oversikt</NavLink>}
          {/* Menyen viser bare moduler som er slått på. Lenkene kommer når modulene bygges. */}
          {enabled.map((m) => (
            <span key={m.module} className="rounded-control px-3 py-2 text-muted">
              {m.name}
            </span>
          ))}
          <div className="mt-auto flex flex-col gap-1">
            {isAdmin && <NavLink to="/innstillinger/moduler">Moduler</NavLink>}
            {isAdmin && <NavLink to="/innstillinger/support">Support-tilgang</NavLink>}
            <button onClick={logout} className="min-h-12 rounded-control px-3 py-2 text-left text-muted hover:bg-raised">
              Logg ut
            </button>
          </div>
        </nav>
        <main className="flex-1 p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

function NavLink({ to, children }: { to: NavTo; children: React.ReactNode }) {
  return (
    <Link
      to={to}
      className="flex min-h-12 items-center rounded-control px-3 hover:bg-raised"
      activeProps={{ className: "bg-accent-bg font-medium" }}
      activeOptions={{ exact: true }}
    >
      {children}
    </Link>
  );
}
