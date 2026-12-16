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
import { aktivFane, omrader } from "../navigasjon";
import { appRoute } from "../router";
import { Faner } from "./Faner";
import { ForsteGangPassord } from "./ForsteGangPassord";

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
  const isAdmin = org.data?.role === "administrator" && !support;
  const [sokApen, setSokApen] = useState(false);
  const omradene = orgId ? omrader({ moduler: enabled.map((m) => m.module), rolle: org.data?.role, admin: isAdmin }) : [];
  const aktiv = aktivFane(omradene, sti);
  // Hurtigsøket finner alle sidene, også dem under «Mer».
  const sider: Side[] = omradene.flatMap((o) => o.faner.map((f) => ({ til: f.til, navn: f.til === "/" ? "I dag" : f.navn, ikon: f.ikon })));

  if (me.must_change_password && !support) return <ForsteGangPassord navn={me.user.name} />;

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
            "fixed inset-y-0 left-0 z-40 w-72 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line bg-surface p-4 md:static md:flex md:w-60 " +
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
            className="mb-3 flex min-h-12 items-center gap-3 rounded-control bg-raised px-3 text-left text-[15px] text-muted hover:bg-raised"
          >
            <Ikon navn="sok" />
            <span className="flex-1">Søk</span>
            <kbd className="hidden text-xs text-muted md:inline">{navigator.platform.startsWith("Mac") ? "⌘K" : "Ctrl K"}</kbd>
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
          {omradene.map((o) => (
            <Link
              key={o.id}
              to={o.faner[0].til}
              className={
                "flex min-h-12 items-center gap-3 rounded-control px-3 text-[15px] " +
                (aktiv?.omrade.id === o.id ? "bg-accent-bg font-medium text-text [&_svg]:text-link" : "text-muted hover:bg-raised hover:text-text")
              }
            >
              <Ikon navn={o.ikon} />
              {o.navn}
            </Link>
          ))}
          <div className="mt-auto flex flex-col gap-1 pt-4">
            <button onClick={logout} className="min-h-12 rounded-control px-3 text-left text-[15px] text-muted hover:bg-raised hover:text-text">
              Logg ut
            </button>
          </div>
        </nav>
        <main ref={hoved} className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6 lg:px-10 lg:py-8">
          {aktiv && <Faner omrade={aktiv.omrade} aktiv={aktiv.fane} />}
          <Outlet />
        </main>
        <Meldinger />
        <Bekreftelser />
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
      className="flex min-h-12 items-center gap-3 rounded-control px-3 text-[15px] text-muted hover:bg-raised hover:text-text"
      activeProps={{ className: "bg-accent-bg !font-medium !text-text [&_svg]:text-link" }}
      activeOptions={{ exact: !!exact }}
    >
      <Ikon navn={ikon} />
      {children}
    </Link>
  );
}
