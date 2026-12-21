import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Bekreftelser } from "../lib/bekreft";
import { Meldinger } from "../lib/melding";
import { Hurtigsok, type Side } from "../Hurtigsok";
import { Varsler } from "../Varsler";
import { Ikon } from "../ikoner";
import { api, orgStore, supportStore } from "../lib/api";
import { orgQuery } from "../lib/queries";
import { aktivApp, alleSider, apper, erEnkeltApp } from "../navigasjon";
import { appRoute } from "../router";
import { AppRad, huskSist, Meg } from "./AppRad";
import { AktivContext, Toppmeny } from "./Toppmeny";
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
  const appene = orgId ? apper({ moduler: enabled.map((m) => m.module), rolle: org.data?.role, admin: isAdmin }) : [];
  const aktiv = aktivApp(appene, sti);
  // Bare én kjøpt app: ingen app-rad, og Hjem utgår, så startsiden er appens første valg.
  const enkelt = !!orgId && !!org.data && erEnkeltApp(appene) && appene.length > 0 && appene[0].id !== "hjem";
  const forste = appene[0]?.valg[0]?.sider[0]?.til;
  useEffect(() => {
    if (enkelt && sti === "/" && forste) navigate({ to: forste, replace: true });
  }, [enkelt, sti, forste, navigate]);
  const innstillingerTil = isAdmin || org.data?.role === "driftsleder" ? "/innstillinger/bedrift" : "/innstillinger/konto";
  useEffect(() => {
    if (aktiv) huskSist(aktiv.app, sti);
    // Stedet åpner på fanen til appen du kom fra.
    if (aktiv && aktiv.app.id !== "steder" && aktiv.app.id !== "innstillinger") {
      try {
        sessionStorage.setItem("sd-kom-fra", aktiv.app.id);
      } catch {
        // Uten lagring åpner stedet på Oversikt.
      }
    }
  }, [aktiv, sti]);
  // Hurtigsøket finner alle sidene, også dem som ennå ligger som små valg under et valg.
  const sider: Side[] = alleSider(appene).map((s) => ({ til: s.til, navn: s.navn, ikon: s.app.ikon }));
  const meg = <Meg navn={me.user.name} loggUt={logout} />;
  const sok = (
    <button
      onClick={() => setSokApen(true)}
      aria-label="Søk"
      className="flex min-h-12 items-center gap-2 rounded-control border border-line bg-bg px-3 text-sm text-muted hover:bg-raised hover:text-text"
    >
      <Ikon navn="sok" />
      <kbd className="hidden font-sans md:inline">{navigator.platform.startsWith("Mac") ? "⌘K" : "Ctrl K"}</kbd>
    </button>
  );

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
      <Hurtigsok sider={sider} sesongdrift={sesongdrift} apen={sokApen} setApen={setSokApen} />
      <div className="relative flex min-h-0 flex-1">
        {!enkelt && (
          <AppRad
            apper={appene}
            aktivId={aktiv?.app.id}
            ekstra={me.platform_admin ? { til: "/plattform", navn: "Drift", ikon: "rapport" } : null}
            meg={meg}
          />
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <Toppmeny
            aktiv={aktiv}
            visLogo={enkelt}
            hoyre={
              <>
                {orgId && <Varsler variant="topp" />}
                {sok}
                {enkelt && (
                  <Link
                    to={innstillingerTil}
                    aria-label="Innstillinger"
                    title="Innstillinger"
                    className="grid size-12 place-items-center rounded-control text-muted hover:bg-raised hover:text-text"
                  >
                    <Ikon navn="innstillinger" />
                  </Link>
                )}
                <div className={enkelt ? "" : "md:hidden"}>
                  <Meg navn={me.user.name} loggUt={logout} kompakt />
                </div>
              </>
            }
          />
          <main ref={hoved} className={"min-w-0 flex-1 overflow-y-auto p-4 sm:p-6 md:pb-6 lg:px-8 lg:py-8 2xl:px-12 " + (enkelt ? "" : "pb-24 sm:pb-24")}>
            <AktivContext.Provider value={aktiv}>
              <Outlet />
            </AktivContext.Provider>
          </main>
        </div>
        <Meldinger />
        <Bekreftelser />
      </div>
    </div>
  );
}
