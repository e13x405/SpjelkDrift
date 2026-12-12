import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useNavigate } from "@tanstack/react-router";
import { api, orgStore } from "../lib/api";
import { orgQuery } from "../lib/queries";
import { appRoute } from "../router";

export function AppShell() {
  const { me, orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  async function logout() {
    await api.POST("/api/auth/logout");
    orgStore.clear();
    queryClient.clear();
    navigate({ to: "/logg-inn" });
  }

  const enabled = org.data?.modules.filter((m) => m.enabled) ?? [];

  return (
    <div className="flex min-h-full">
      <nav className="flex w-60 shrink-0 flex-col gap-1 border-r border-line bg-surface p-4">
        <div className="mb-4">
          <div className="font-semibold">{org.data?.name ?? "SpjelkDrift"}</div>
          <div className="text-sm text-muted">{me.user.name}</div>
        </div>
        <NavLink to="/">Oversikt</NavLink>
        {/* Menyen viser bare moduler som er slått på. Lenkene kommer når modulene bygges. */}
        {enabled.map((m) => (
          <span key={m.module} className="rounded-control px-3 py-2 text-muted">
            {m.name}
          </span>
        ))}
        <div className="mt-auto flex flex-col gap-1">
          {org.data?.role === "administrator" && <NavLink to="/innstillinger/moduler">Moduler</NavLink>}
          <button onClick={logout} className="rounded-control px-3 py-2 text-left text-muted hover:bg-raised">
            Logg ut
          </button>
        </div>
      </nav>
      <main className="flex-1 p-8">
        <Outlet />
      </main>
    </div>
  );
}

function NavLink({ to, children }: { to: "/" | "/innstillinger/moduler"; children: React.ReactNode }) {
  return (
    <Link
      to={to}
      className="rounded-control px-3 py-2 hover:bg-raised"
      activeProps={{ className: "bg-accent-bg font-medium" }}
      activeOptions={{ exact: true }}
    >
      {children}
    </Link>
  );
}
