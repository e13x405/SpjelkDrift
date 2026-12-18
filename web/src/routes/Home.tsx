import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { orgQuery } from "../lib/queries";
import { appRoute } from "../router";
import { Card, PageHeader } from "../ui";
import { KomIGang } from "./oversikt/KomIGang";
import { Hurtiglenker } from "./oversikt/Hurtiglenker";
import { TrengerDeg } from "./oversikt/TrengerDeg";
import { Oversikt } from "./oversikt/Oversikt";
import { Verdi } from "./oversikt/Verdi";

export function Home() {
  const { me, orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const sesongdrift = org.data?.modules.some((m) => m.module === "sesongdrift" && m.enabled);
  const timer = !!org.data?.modules.some((m) => m.module === "timer" && m.enabled);
  const leder = org.data?.role === "administrator" || org.data?.role === "driftsleder";

  const moduler = org.data?.modules.filter((m) => m.enabled).map((m) => m.module) ?? [];
  const komIGang = orgId ? (
    <>
      {leder && <KomIGang orgId={orgId} moduler={moduler} />}
      <Hurtiglenker />
    </>
  ) : null;

  if (sesongdrift) return <Oversikt timer={timer} leder={leder} topp={komIGang} />;

  // Uten brøyting: «I dag» er det som trenger lederen, og hovedhandlingen er «Ny oppgave».
  return (
    <div className="max-w-4xl space-y-5">
      <PageHeader over={`Hei, ${me.user.name.split(" ")[0]}`} title="I dag">
        {orgId && leder && (
          <Link
            to="/oppgaver"
            search={{ id: "ny" }}
            className="flex h-14 items-center rounded-control bg-action px-6 font-semibold text-on-action"
          >
            Ny oppgave
          </Link>
        )}
      </PageHeader>
      {komIGang}
      {orgId && leder && <TrengerDeg timer={timer} />}
      {orgId && leder && <Verdi />}
      {orgId && !leder && (
        <Card>
          <p>
            Oppgavene dine finner du under{" "}
            <Link to="/oppgaver" className="font-semibold text-link hover:underline">
              Oppfølging
            </Link>
            .
          </p>
        </Card>
      )}
      {!orgId && (
        <Card>
          <p className="text-muted">Du er ikke med i noen organisasjon ennå.</p>
        </Card>
      )}
    </div>
  );
}
