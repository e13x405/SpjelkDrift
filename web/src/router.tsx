import { kortIdTilUuid } from "./lib/kortid";
import type { QueryClient } from "@tanstack/react-query";
import {
  Outlet,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
} from "@tanstack/react-router";
import { orgStore, supportStore } from "./lib/api";
import { forhand } from "./lib/forhand";
import { meQuery } from "./lib/queries";
import { AppShell } from "./routes/AppShell";
import { FinnesIkke, NoeGikkGalt } from "./routes/Feilside";
import { Login } from "./routes/Login";
import { SideOmriss } from "./ui";

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: Outlet,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/logg-inn",
  component: Login,
  // `til`: siden brukeren skulle til, f.eks. fra en QR-etikett. Bare stier i appen. `google`: svaret fra innlogging med Google.
  validateSearch: (s: Record<string, unknown>): { til?: string; google?: string } => ({
    ...(typeof s.til === "string" && s.til.startsWith("/") && !s.til.startsWith("//") ? { til: s.til } : {}),
    ...(typeof s.google === "string" ? { google: s.google } : {}),
  }),
});

// Offentlig: kunden signerer en avtale fra en lenke, uten innlogging.
const signerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/signer/$token",
  component: lazyRouteComponent(() => import("./routes/Signer"), "Signer"),
});

// Offentlig: siden kunden åpner fra meldingen om at stedet er ferdig.
const turRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/tur/$token",
  component: lazyRouteComponent(() => import("./routes/TurMelding"), "TurMelding"),
});

// Offentlig: feilmelding fra en QR-kode på stedet, og kvitteringen der man følger saken.
const meldRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/meld/$token",
  component: lazyRouteComponent(() => import("./routes/Meld"), "Meld"),
});

const kvitteringRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/meld/kvittering/$receipt",
  component: lazyRouteComponent(() => import("./routes/Meld"), "Kvittering"),
});

// Offentlig: invitasjon til organisasjonen. Den inviterte lager konto eller logger inn.
const invitasjonRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/invitasjon/$token",
  component: lazyRouteComponent(() => import("./routes/Invitasjon"), "Invitasjon"),
});

// Offentlig: lenke for nytt passord som driftslederen har laget.
const nyttPassordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/nytt-passord/$token",
  component: lazyRouteComponent(() => import("./routes/NyttPassord"), "NyttPassord"),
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
  component: lazyRouteComponent(() => import("./routes/Kundeside"), "Kundeside"),
});

// Alt under her krever innlogging og en valgt organisasjon.
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "app",
  beforeLoad: async ({ context, location }) => {
    const me = await context.queryClient.ensureQueryData({ ...meQuery, revalidateIfStale: true });
    if (!me) throw redirect({ to: "/logg-inn", search: location.href === "/" ? {} : { til: location.href } });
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
  // Omrisset hører hjemme inne i menyen, ikke alene på en tom side før brukeren er lest.
  pendingMs: Infinity,
});

const homeRoute = createRoute({ getParentRoute: () => appRoute, path: "/", loader: forhand.hjem, component: lazyRouteComponent(() => import("./routes/Home"), "Home") });

// Gamle adresser til sidene som nå er deler av Bedriften. Lenker og bokmerker virker fortsatt.
const tilBedrift = (hash: string) => () => {
  throw redirect({ to: "/innstillinger/bedrift", hash });
};
const moduleSettingsRoute = createRoute({ getParentRoute: () => appRoute, path: "/innstillinger/moduler", beforeLoad: tilBedrift("funksjoner") });

// Sesongdrift: steder, ruter, kunder og avtaler. «ny» som id betyr nytt.
// Steder og kunder er én liste. Den gamle adressen virker fortsatt.
const stederRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/steder",
  beforeLoad: () => {
    throw redirect({ to: "/kunder" });
  },
});
const stedEditorRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/steder/$id",
  loader: forhand.sted,
  component: lazyRouteComponent(() => import("./routes/steder/StedEditor"), "StedEditor"),
  // ?kunde=… fyller inn kunden når stedet lages fra kundesiden.
  validateSearch: (s: Record<string, unknown>): { kunde?: string; fane?: "oversikt" | "sjafor" | "aktivitet" | "dokumenter" } => ({
    ...(typeof s.kunde === "string" ? { kunde: s.kunde } : {}),
    ...(s.fane === "oversikt" || s.fane === "sjafor" || s.fane === "aktivitet" || s.fane === "dokumenter" ? { fane: s.fane } : {}),
  }),
});
// Bygget på et sted: etasjer, utstyr og kontroller.
const byggetRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/steder/$id/bygget",
  component: lazyRouteComponent(() => import("./routes/steder/Bygget"), "Bygget"),
});
// Kontroll: byggene med utstyr, status og vei til tegningene.
const kontrollRoute = createRoute({ getParentRoute: () => appRoute, path: "/kontroll", component: lazyRouteComponent(() => import("./routes/kjerne/Kontroll"), "Kontroll"), validateSearch: (s: Record<string, unknown>): { vis?: "rapporter" } => (s.vis === "rapporter" ? { vis: "rapporter" } : {}) });
const ruterRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/ruter",
  loader: forhand.ruter,
  component: lazyRouteComponent(() => import("./routes/ruter/Ruter"), "Ruter"),
  // ?rute= åpner ruta ved siden av kartet, og ?vis=uten-rute stedene som ikke står på noen.
  validateSearch: (s: Record<string, unknown>): { rute?: string; vis?: "uten-rute" } =>
    typeof s.rute === "string" ? { rute: s.rute } : s.vis === "uten-rute" ? { vis: s.vis } : {},
});
const ruteRoute = createRoute({ getParentRoute: () => appRoute, path: "/ruter/$id", loader: forhand.rute, component: lazyRouteComponent(() => import("./routes/ruter/RuteEditor"), "RuteEditor") });
// Den nye rutetegneren. Ligger ved siden av den gamle til den er prøvd.
const ruteTegnerRoute = createRoute({ getParentRoute: () => appRoute, path: "/ruter/$id/tegn", loader: forhand.rute, component: lazyRouteComponent(() => import("./routes/ruter/tegner/Rutetegner"), "Rutetegner") });
const kunderRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/kunder",
  loader: forhand.kunder,
  component: lazyRouteComponent(() => import("./routes/kunder/Kunder"), "Kunder"),
  // ?vis=… viser bare det som mangler noe, f.eks. fra kortet «Må ryddes» på Hjem.
  validateSearch: (s: Record<string, unknown>): { vis?: "uten-rute" | "uten-avtale" | "uten-kunde" | "arkiv" } =>
    s.vis === "uten-rute" || s.vis === "uten-avtale" || s.vis === "uten-kunde" || s.vis === "arkiv" ? { vis: s.vis } : {},
});
const kundeRoute = createRoute({ getParentRoute: () => appRoute, path: "/kunder/$id", loader: forhand.kunde, component: lazyRouteComponent(() => import("./routes/kunder/Kunde"), "Kunde") });

// Hva hver kunde skal betale etter snøfallet. Hører til Sesong og trenger ikke appen Penger.
const aFakturereRoute = createRoute({ getParentRoute: () => appRoute, path: "/a-fakturere", loader: forhand.aFakturere, component: lazyRouteComponent(() => import("./routes/faktura/AFakturere"), "AFakturere") });
const fakturaRoute = createRoute({ getParentRoute: () => appRoute, path: "/fakturagrunnlag", component: lazyRouteComponent(() => import("./routes/faktura/Fakturagrunnlag"), "Fakturagrunnlag") });

// Kjernen: oppgaver, avvik, objekter og sjekklister.
const oppgaverRoute = createRoute({ getParentRoute: () => appRoute, path: "/oppgaver", component: lazyRouteComponent(() => import("./routes/kjerne/Oppgaver"), "Oppgaver"), validateSearch: (s: Record<string, unknown>): { id?: string } => (typeof s.id === "string" ? { id: s.id } : {}), });
const avvikRoute = createRoute({ getParentRoute: () => appRoute, path: "/avvik", component: lazyRouteComponent(() => import("./routes/kjerne/Avvik"), "Avvik"), validateSearch: (s: Record<string, unknown>): { id?: string } => (typeof s.id === "string" ? { id: s.id } : {}), });
const objekterRoute = createRoute({ getParentRoute: () => appRoute, path: "/objekter", component: lazyRouteComponent(() => import("./routes/kjerne/Objekter"), "Objekter"), validateSearch: (s: Record<string, unknown>): { id?: string } => (typeof s.id === "string" ? { id: s.id } : {}), });
// QR-etiketten på et objekt peker hit: {base}/o/{kort-id}. Den lange uuid-en fra eldre etiketter virker også.
const objektLenkeRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/o/$id",
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/objekter", search: { id: kortIdTilUuid(params.id) ?? params.id } });
  },
});
const brukereRoute = createRoute({ getParentRoute: () => appRoute, path: "/innstillinger/brukere", loader: forhand.brukere, component: lazyRouteComponent(() => import("./routes/Brukere"), "Brukere") });
const vedlikeholdRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/vedlikehold",
  component: lazyRouteComponent(() => import("./routes/kjerne/Vedlikehold"), "Vedlikehold"),
  validateSearch: (s: Record<string, unknown>): { sted?: string } => (typeof s.sted === "string" ? { sted: s.sted } : {}),
});
const brannvernRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/brannvern",
  component: lazyRouteComponent(() => import("./routes/kjerne/Brannvern"), "Brannvern"),
  validateSearch: (s: Record<string, unknown>): { sted?: string } => (typeof s.sted === "string" ? { sted: s.sted } : {}),
});
const liveRoute = createRoute({ getParentRoute: () => appRoute, path: "/live", loader: forhand.live, component: lazyRouteComponent(() => import("./routes/oversikt/Live"), "Live") });
const sakerRoute = createRoute({ getParentRoute: () => appRoute, path: "/saker", component: lazyRouteComponent(() => import("./routes/kjerne/Saker"), "Saker") });
const manedenRoute = createRoute({ getParentRoute: () => appRoute, path: "/maneden", component: lazyRouteComponent(() => import("./routes/faktura/Maneden"), "Maneden") });
const timerRoute = createRoute({ getParentRoute: () => appRoute, path: "/timer", component: lazyRouteComponent(() => import("./routes/timer/Timer"), "Timer") });
const arshjulRoute = createRoute({ getParentRoute: () => appRoute, path: "/arshjul", component: lazyRouteComponent(() => import("./routes/kjerne/Arshjul"), "Arshjul") });
const utkallRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/utkall",
  loader: forhand.utkall,
  component: lazyRouteComponent(() => import("./routes/utkall/Utkall"), "Utkall"),
  validateSearch: (s: Record<string, unknown>): { id?: string } => (typeof s.id === "string" ? { id: s.id } : {}),
});
const turloggRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/turlogg",
  loader: forhand.turlogg,
  component: lazyRouteComponent(() => import("./routes/oversikt/Turlogg"), "Turlogg"),
  validateSearch: (s: Record<string, unknown>): { id?: string; sted?: string; rute?: string } => ({
    ...(typeof s.id === "string" ? { id: s.id } : {}),
    ...(typeof s.sted === "string" ? { sted: s.sted } : {}),
    ...(typeof s.rute === "string" ? { rute: s.rute } : {}),
  }),
});
const maskinerRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/maskiner",
  component: lazyRouteComponent(() => import("./routes/kjerne/Maskiner"), "Maskiner"),
  validateSearch: (s: Record<string, unknown>): { id?: string } => (typeof s.id === "string" ? { id: s.id } : {}),
});
const rapportRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/rapport",
  component: lazyRouteComponent(() => import("./routes/RapportSide"), "RapportSide"),
});
const kontrollrapporterRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/kontrollrapporter",
  beforeLoad: () => {
    throw redirect({ to: "/kontroll", search: { vis: "rapporter" } });
  },
});
const hmsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/hms",
  component: lazyRouteComponent(() => import("./routes/kjerne/Hms"), "Hms"),
  validateSearch: (s: Record<string, unknown>): { id?: string } => (typeof s.id === "string" ? { id: s.id } : {}),
});
const sjekklisterRoute = createRoute({ getParentRoute: () => appRoute, path: "/sjekklister", component: lazyRouteComponent(() => import("./routes/Maler"), "Maler") });

const bedriftRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/innstillinger/bedrift",
  loader: forhand.bedrift,
  component: lazyRouteComponent(() => import("./routes/Bedrift"), "Bedrift"),
});

const kontoRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/innstillinger/konto",
  // Svaret når man kommer tilbake fra Google.
  validateSearch: (s: Record<string, unknown>): { google?: string } => (typeof s.google === "string" ? { google: s.google } : {}),
  component: lazyRouteComponent(() => import("./routes/Konto"), "Konto"),
});

const endringsloggRoute = createRoute({ getParentRoute: () => appRoute, path: "/innstillinger/endringslogg", beforeLoad: tilBedrift("endringslogg") });

const supportSettingsRoute = createRoute({ getParentRoute: () => appRoute, path: "/innstillinger/support", beforeLoad: tilBedrift("support") });

// Emils driftsdashbord. Serveren sperrer for alle andre enn plattform-administratoren.
const plattformRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/plattform",
  beforeLoad: ({ context }) => {
    if (!context.me.platform_admin) throw redirect({ to: "/" });
  },
  component: lazyRouteComponent(() => import("./routes/plattform/Plattform"), "Plattform"),
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  signerRoute,
  turRoute,
  meldRoute,
  kvitteringRoute,
  invitasjonRoute,
  nyttPassordRoute,
  kundesideRoute,
  appRoute.addChildren([
    homeRoute,
    moduleSettingsRoute,
    bedriftRoute,
    oppgaverRoute,
    avvikRoute,
    hmsRoute,
    rapportRoute,
    maskinerRoute,
    objekterRoute,
    objektLenkeRoute,
    sjekklisterRoute,
    arshjulRoute,
    kontrollrapporterRoute,
    kontrollRoute,
    manedenRoute,
    timerRoute,
    brannvernRoute,
    vedlikeholdRoute,
    brukereRoute,
    supportSettingsRoute,
    kontoRoute,
    endringsloggRoute,
    plattformRoute,
    stederRoute,
    stedEditorRoute,
    byggetRoute,
    turloggRoute,
    liveRoute,
    sakerRoute,
    utkallRoute,
    ruterRoute,
    ruteRoute,
    ruteTegnerRoute,
    kunderRoute,
    kundeRoute,
    aFakturereRoute,
    fakturaRoute,
  ]),
]);

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({
    routeTree,
    context: { queryClient },
    // Kode og data hentes når musa er over lenken (se lib/forhand.ts). React Query avgjør hva som er ferskt.
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    defaultNotFoundComponent: FinnesIkke,
    defaultErrorComponent: NoeGikkGalt,
    // Er siden ikke klar etter 200 ms, vises et stille omriss. Raske sider byttes rett over, uten animasjon.
    defaultPendingComponent: SideOmriss,
    defaultPendingMs: 200,
    defaultPendingMinMs: 300,
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}

export { appRoute, byggetRoute, invitasjonRoute, kontoRoute, kundeRoute, kunderRoute, kvitteringRoute, meldRoute, nyttPassordRoute, ruteRoute, ruterRoute, ruteTegnerRoute, signerRoute, stedEditorRoute, turRoute };
