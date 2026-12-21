// Hjem: det som trenger deg fra alle appene. Med brøyting står et kort med det som skjer akkurat nå, og
// hovedhandlingen er «Kall ut sjåfører». Uten brøyting er hovedhandlingen «Ny oppgave».
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useApper } from "../lib/apper";
import { liveQuery } from "../lib/drift";
import { orgQuery } from "../lib/queries";
import { appRoute } from "../router";
import { Card, PageHeader, Progress } from "../ui";
import { KomIGang } from "./oversikt/KomIGang";
import { Hurtiglenker } from "./oversikt/Hurtiglenker";
import { TrengerDeg } from "./oversikt/TrengerDeg";
import { Verdi } from "./oversikt/Verdi";

const iDag = () =>
  new Date().toLocaleDateString("nb-NO", { weekday: "long", day: "numeric", month: "long" }).replace(/^./, (c) => c.toUpperCase());

export function Home() {
  const { me, orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const sesongdrift = !!org.data?.modules.some((m) => m.module === "sesongdrift" && m.enabled);
  const timer = !!org.data?.modules.some((m) => m.module === "timer" && m.enabled);
  const leder = org.data?.role === "administrator" || org.data?.role === "driftsleder";
  const apper = useApper();
  const moduler = org.data?.modules.filter((m) => m.enabled).map((m) => m.module) ?? [];

  return (
    <div className="max-w-[120rem] space-y-5">
      <PageHeader over={`${iDag()} · hei, ${me.user.name.split(" ")[0]}`} title="I dag">
        {orgId && leder && sesongdrift && (
          <Link to="/utkall" className="flex h-14 items-center rounded-control bg-action px-6 font-semibold text-on-action">
            Kall ut sjåfører
          </Link>
        )}
        {orgId && leder && !sesongdrift && apper.bygg && (
          <Link to="/oppgaver" search={{ id: "ny" }} className="flex h-14 items-center rounded-control bg-action px-6 font-semibold text-on-action">
            Ny oppgave
          </Link>
        )}
      </PageHeader>
      {orgId && leder && <KomIGang orgId={orgId} moduler={moduler} />}
      {orgId && <Hurtiglenker />}
      {orgId && sesongdrift && <LiveKort />}
      {orgId && leder && (
        <div className="flex flex-wrap items-start gap-5">
          <div className="min-w-0 flex-[2_1_480px]">
            <TrengerDeg timer={timer} sesongdrift={sesongdrift} apper={apper} />
          </div>
          {(apper.bygg || apper.penger) && (
            <div className="min-w-0 flex-[1_1_320px]">
              <Verdi sesongdrift={sesongdrift} apper={apper} />
            </div>
          )}
        </div>
      )}
      {orgId && !leder && apper.bygg && (
        <Card>
          <p>
            Oppgavene dine finner du under{" "}
            <Link to="/oppgaver" className="font-semibold text-link hover:underline">
              Bygg › Saker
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

/** Brøyting akkurat nå: turer i gang og hvor langt de har kommet. Klikk går til Live. */
function LiveKort() {
  const live = useQuery(liveQuery);
  const turer = live.data ?? [];
  const ferdig = turer.reduce((s, t) => s + t.done, 0);
  const totalt = turer.reduce((s, t) => s + t.total, 0);
  return (
    <Link to="/live" className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-card bg-surface px-6 py-5 hover:bg-raised">
      <span className="flex items-center gap-2 font-semibold">
        <span className={"size-2 rounded-full " + (turer.length > 0 ? "bg-ok" : "bg-line")} aria-hidden />
        Live
      </span>
      <span className="text-muted">
        {turer.length === 0 ? "Ingen turer i gang" : `${turer.length} ${turer.length === 1 ? "tur" : "turer"} i gang`}
      </span>
      {totalt > 0 && (
        <span className="flex items-center gap-2">
          <Progress verdi={ferdig / totalt} />
          <span className="tall text-sm text-muted">
            {ferdig} av {totalt} steder
          </span>
        </span>
      )}
      <span className="ml-auto text-link">Se kartet ›</span>
    </Link>
  );
}
