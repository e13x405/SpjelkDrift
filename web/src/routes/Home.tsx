// Hjem. Med Sesong får de som ikke er ledere, en side om sin egen dag (HjemArbeider). Ledere i bedrifter som bare har Sesong, får HjemSesong. Ellers: det som trenger deg fra alle appene. Med brøyting står et kort med det som skjer akkurat nå, og
// hovedhandlingen er «Kall ut sjåfører». Uten brøyting er hovedhandlingen «Ny oppgave».
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { tilgjengeligeKort, useHjemKort } from "../lib/hjem";
import { useApper, type Apper } from "../lib/apper";
import { orgQuery } from "../lib/queries";
import { appRoute } from "../router";
import { Card, PageHeader } from "../ui";
import { KomIGang } from "./oversikt/KomIGang";
import { HjemArbeider } from "./oversikt/HjemArbeider";
import { HjemSesong } from "./oversikt/HjemSesong";
import { Hurtiglenker } from "./oversikt/Hurtiglenker";
import { TrengerDeg } from "./oversikt/TrengerDeg";
import { LiveKort, NattKort, OppfolgingKort, SisteNattKort } from "./oversikt/SesongKort";
import { TilpassHjem } from "./oversikt/TilpassHjem";
import { Verdi } from "./oversikt/Verdi";

export function Home() {
  const { me, orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const sesongdrift = !!org.data?.modules.some((m) => m.module === "sesongdrift" && m.enabled);
  const timer = !!org.data?.modules.some((m) => m.module === "timer" && m.enabled);
  const leder = org.data?.role === "administrator" || org.data?.role === "driftsleder";
  const apper = useApper();
  const moduler = org.data?.modules.filter((m) => m.enabled).map((m) => m.module) ?? [];
  const kort = useHjemKort(me.user.id, orgId ?? "", tilgjengeligeKort(apper, leder));
  const [tilpass, setTilpass] = useState(false);
  const saker = !leder && apper.bygg && (
    <Card>
      <p>
        Oppgavene dine finner du under{" "}
        <Link to="/oppgaver" className="font-semibold text-link hover:underline">
          Bygg › Saker
        </Link>
        .
      </p>
    </Card>
  );
  if (orgId && !leder && apper.sesong)
    return (
      <HjemArbeider megId={me.user.id} kanKjore={org.data?.role === "feltarbeider" || org.data?.role === "leverandor"}>
        {saker}
      </HjemArbeider>
    );
  // Har bedriften bare Sesong, er hele siden om brøytingen.
  if (orgId && apper.sesong && !apper.bygg && !apper.penger && !apper.mannskap) return <HjemSesong orgId={orgId} brukerId={me.user.id} />;

  return (
    <div className="max-w-[120rem] space-y-5">
      <PageHeader title="I dag">
        {orgId && kort.alle.length > 0 && (
          <button type="button" onClick={() => setTilpass((v) => !v)} className="flex h-12 items-center rounded-control bg-surface px-4 font-semibold hover:bg-raised">
            Tilpass
          </button>
        )}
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
      {orgId && tilpass && <TilpassHjem {...kort} lukk={() => setTilpass(false)} />}
      {orgId && (
        <div className="flex flex-wrap items-stretch gap-4">
          {kort.synlige.map((k) => (
            <div key={k.id} className={k.storrelse === "liten" ? "min-w-0 flex-[1_1_16rem]" : "min-w-0 flex-[2_1_26rem]"}>
              {kortInnhold(k.id, { timer, sesongdrift, apper })}
            </div>
          ))}
        </div>
      )}
      {orgId && saker}
      {!orgId && (
        <Card>
          <p className="text-muted">Du er ikke med i noen organisasjon ennå.</p>
        </Card>
      )}
    </div>
  );
}

function kortInnhold(id: string, { timer, sesongdrift, apper }: { timer: boolean; sesongdrift: boolean; apper: Apper }) {
  switch (id) {
    case "live":
      return <LiveKort />;
    case "siste":
      return <SisteNattKort />;
    case "oppfolging":
      return <OppfolgingKort />;
    case "natt":
      return <NattKort />;
    case "trenger":
      return <TrengerDeg timer={timer} sesongdrift={sesongdrift} apper={apper} />;
    case "verdi":
      return <Verdi sesongdrift={sesongdrift} apper={apper} />;
    default:
      return null;
  }
}
