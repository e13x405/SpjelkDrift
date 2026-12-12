import type { QueryClient } from "@tanstack/react-query";
import {
  Outlet,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  redirect,
} from "@tanstack/react-router";
import { orgStore } from "./lib/api";
import { meQuery } from "./lib/queries";
import { AppShell } from "./routes/AppShell";
import { Home } from "./routes/Home";
import { Login } from "./routes/Login";
import { ModuleSettings } from "./routes/ModuleSettings";

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: Outlet,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/logg-inn",
  component: Login,
});

// Alt under her krever innlogging og en valgt organisasjon.
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "app",
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (!me) throw redirect({ to: "/logg-inn" });
    const orgs = me.organizations;
    if (orgs.length === 0) return { me, orgId: null };
    const saved = orgStore.get();
    const orgId = orgs.some((o) => o.organization_id === saved) ? saved! : orgs[0].organization_id;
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

const routeTree = rootRoute.addChildren([loginRoute, appRoute.addChildren([homeRoute, moduleSettingsRoute])]);

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({ routeTree, context: { queryClient }, defaultPreload: "intent" });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}

export { appRoute };
