import type { QueryClient } from "@tanstack/react-query";
import {
  Outlet,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  redirect,
} from "@tanstack/react-router";
import { orgStore, supportStore } from "./lib/api";
import { meQuery } from "./lib/queries";
import { AppShell } from "./routes/AppShell";
import { Bedrift } from "./routes/Bedrift";
import { Signer } from "./routes/Signer";
import { Brukere } from "./routes/Brukere";
import { Vedlikehold } from "./routes/kjerne/Vedlikehold";
import { Timer } from "./routes/timer/Timer";
import { Arshjul } from "./routes/kjerne/Arshjul";
import { Avvik } from "./routes/kjerne/Avvik";
import { Objekter } from "./routes/kjerne/Objekter";
import { Oppgaver } from "./routes/kjerne/Oppgaver";
import { Sjekklister } from "./routes/kjerne/Sjekklister";
import { Kvittering, Meld } from "./routes/Meld";
import { Invitasjon } from "./routes/Invitasjon";
import { Kundeside } from "./routes/Kundeside";
import { Home } from "./routes/Home";
import { Login } from "./routes/Login";
import { ModuleSettings } from "./routes/ModuleSettings";
import { Fakturagrunnlag } from "./routes/faktura/Fakturagrunnlag";
import { Kunde } from "./routes/kunder/Kunde";
import { Kunder } from "./routes/kunder/Kunder";
import { RuteEditor } from "./routes/ruter/RuteEditor";
import { Ruter } from "./routes/ruter/Ruter";
import { StedEditor } from "./routes/steder/StedEditor";
import { Steder } from "./routes/steder/Steder";
import { Plattform } from "./routes/plattform/Plattform";
import { SupportSettings } from "./routes/SupportSettings";

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: Outlet,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/logg-inn",
  component: Login,
});

// Offentlig: kunden signerer en avtale fra en lenke, uten innlogging.
const signerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/signer/$token",
  component: Signer,
});

// Offentlig: feilmelding fra en QR-kode på stedet, og kvitteringen der man følger saken.
const meldRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/meld/$token",
  component: Meld,
});

const kvitteringRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/meld/kvittering/$receipt",
  component: Kvittering,
});

// Offentlig: invitasjon til organisasjonen. Den inviterte lager konto eller logger inn.
const invitasjonRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/invitasjon/$token",
  component: Invitasjon,
});

// Kundesiden: for innloggede med rollen kunde. Egen enkel side uten menyen til de ansatte.
const kundesideRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/kundeside",
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (!me) throw redirect({ to: "/logg-inn" });
    const kunder = me.organizations.filter((o) => o.role === "kunde");
    if (kunder.length === 0) throw redirect({ to: "/" });
    const saved = orgStore.get();
    const orgId = kunder.some((o) => o.organization_id === saved) ? saved! : kunder[0].organization_id;
    orgStore.set(orgId);
  },
  component: Kundeside,
});

// Alt under her krever innlogging og en valgt organisasjon.
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "app",
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (!me) throw redirect({ to: "/logg-inn" });
    // Support-modus: plattform-administratoren er inne hos en kunde som har gitt tilgang.
    const support = me.platform_admin ? supportStore.get() : null;
    if (support) return { me, orgId: support.orgId };
    const orgs = me.organizations;
    if (orgs.length === 0) return { me, orgId: null };
    const saved = orgStore.get();
    // Uten lagret valg: første organisasjon der brukeren er ansatt, ikke kunde.
    const forste = orgs.find((o) => o.role !== "kunde") ?? orgs[0];
    const orgId = orgs.some((o) => o.organization_id === saved) ? saved! : forste.organization_id;
    // Kunder har sin egen side.
    if (orgs.find((o) => o.organization_id === orgId)?.role === "kunde") throw redirect({ to: "/kundeside" });
    orgStore.set(orgId);
    return { me, orgId };
  },
  component: AppShell,
});

const homeRoute = createRoute({ getParentRoute: () => appRoute, path: "/", component: Home });

const moduleSettingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/innstillinger/moduler",
  component: ModuleSettings,
});

// Sesongdrift: steder, ruter, kunder og avtaler. «ny» som id betyr nytt.
const stederRoute = createRoute({ getParentRoute: () => appRoute, path: "/steder", component: Steder });
const stedEditorRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/steder/$id",
  component: StedEditor,
  // ?kunde=… fyller inn kunden når stedet lages fra kundesiden.
  validateSearch: (s: Record<string, unknown>): { kunde?: string } => (typeof s.kunde === "string" ? { kunde: s.kunde } : {}),
});
const ruterRoute = createRoute({ getParentRoute: () => appRoute, path: "/ruter", component: Ruter });
const ruteRoute = createRoute({ getParentRoute: () => appRoute, path: "/ruter/$id", component: RuteEditor });
const kunderRoute = createRoute({ getParentRoute: () => appRoute, path: "/kunder", component: Kunder });
const kundeRoute = createRoute({ getParentRoute: () => appRoute, path: "/kunder/$id", component: Kunde });

const fakturaRoute = createRoute({ getParentRoute: () => appRoute, path: "/fakturagrunnlag", component: Fakturagrunnlag });

// Kjernen: oppgaver, avvik, objekter og sjekklister.
const oppgaverRoute = createRoute({ getParentRoute: () => appRoute, path: "/oppgaver", component: Oppgaver, validateSearch: (s: Record<string, unknown>): { id?: string } => (typeof s.id === "string" ? { id: s.id } : {}), });
const avvikRoute = createRoute({ getParentRoute: () => appRoute, path: "/avvik", component: Avvik, validateSearch: (s: Record<string, unknown>): { id?: string } => (typeof s.id === "string" ? { id: s.id } : {}), });
const objekterRoute = createRoute({ getParentRoute: () => appRoute, path: "/objekter", component: Objekter });
const brukereRoute = createRoute({ getParentRoute: () => appRoute, path: "/innstillinger/brukere", component: Brukere });
const vedlikeholdRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/vedlikehold",
  component: Vedlikehold,
  validateSearch: (s: Record<string, unknown>): { sted?: string } => (typeof s.sted === "string" ? { sted: s.sted } : {}),
});
const timerRoute = createRoute({ getParentRoute: () => appRoute, path: "/timer", component: Timer });
const arshjulRoute = createRoute({ getParentRoute: () => appRoute, path: "/arshjul", component: Arshjul });
const sjekklisterRoute = createRoute({ getParentRoute: () => appRoute, path: "/sjekklister", component: Sjekklister });

const bedriftRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/innstillinger/bedrift",
  component: Bedrift,
});

const supportSettingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/innstillinger/support",
  component: SupportSettings,
});

// Emils driftsdashbord. Serveren sperrer for alle andre enn plattform-administratoren.
const plattformRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/plattform",
  beforeLoad: ({ context }) => {
    if (!context.me.platform_admin) throw redirect({ to: "/" });
  },
  component: Plattform,
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  signerRoute,
  meldRoute,
  kvitteringRoute,
  invitasjonRoute,
  kundesideRoute,
  appRoute.addChildren([
    homeRoute,
    moduleSettingsRoute,
    bedriftRoute,
    oppgaverRoute,
    avvikRoute,
    objekterRoute,
    sjekklisterRoute,
    arshjulRoute,
    timerRoute,
    vedlikeholdRoute,
    brukereRoute,
    supportSettingsRoute,
    plattformRoute,
    stederRoute,
    stedEditorRoute,
    ruterRoute,
    ruteRoute,
    kunderRoute,
    kundeRoute,
    fakturaRoute,
  ]),
]);

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({ routeTree, context: { queryClient }, defaultPreload: "intent" });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}

export { appRoute, invitasjonRoute, kundeRoute, kvitteringRoute, meldRoute, ruteRoute, signerRoute, stedEditorRoute };
