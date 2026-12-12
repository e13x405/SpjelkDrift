import { useQuery } from "@tanstack/react-query";
import { orgQuery } from "../lib/queries";
import { appRoute } from "../router";
import { Card } from "../ui";
import { Oversikt } from "./oversikt/Oversikt";

export function Home() {
  const { me, orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const sesongdrift = org.data?.modules.some((m) => m.module === "sesongdrift" && m.enabled);

  if (sesongdrift) return <Oversikt />;

  return (
    <div className="max-w-2xl space-y-4">
      <h1 className="text-2xl font-semibold">Hei, {me.user.name}</h1>
      <Card>
        {orgId ? (
          <p className="text-muted">Slå på Sesongdrift under Moduler for å få brøyting, steder og live kart.</p>
        ) : (
          <p className="text-muted">Du er ikke med i noen organisasjon ennå.</p>
        )}
      </Card>
    </div>
  );
}
