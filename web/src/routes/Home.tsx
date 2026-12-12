import { appRoute } from "../router";
import { Card } from "../ui";

export function Home() {
  const { me, orgId } = appRoute.useRouteContext();
  return (
    <div className="max-w-2xl space-y-4">
      <h1 className="text-2xl font-semibold">Hei, {me.user.name}</h1>
      <Card>
        {orgId ? (
          <p className="text-muted">Skjelettet virker. Her kommer dagens oppgaver når kjernen er bygget.</p>
        ) : (
          <p className="text-muted">Du er ikke med i noen organisasjon ennå.</p>
        )}
      </Card>
    </div>
  );
}
