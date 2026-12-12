import { useQuery } from "@tanstack/react-query";
import { orgQuery } from "../lib/queries";
import { appRoute } from "../router";
import { Card } from "../ui";
import { Oppfolging } from "./oversikt/Oppfolging";
import { Oversikt } from "./oversikt/Oversikt";

export function Home() {
  const { me, orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const sesongdrift = org.data?.modules.some((m) => m.module === "sesongdrift" && m.enabled);
  const timer = !!org.data?.modules.some((m) => m.module === "timer" && m.enabled);
  const leder = org.data?.role === "administrator" || org.data?.role === "driftsleder";

  if (sesongdrift) return <Oversikt timer={timer} leder={leder} />;

  return (
    <div className="max-w-4xl space-y-4">
      <h1 className="text-2xl font-semibold">Hei, {me.user.name}</h1>
      {orgId && leder && (
        <div className="flex flex-wrap gap-3.5">
          <Oppfolging timer={timer} />
        </div>
      )}
      {!orgId && (
        <Card>
          <p className="text-muted">Du er ikke med i noen organisasjon ennå.</p>
        </Card>
      )}
    </div>
  );
}
