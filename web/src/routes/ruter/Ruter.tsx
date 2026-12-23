// Alle rutene i ett kart, med listen ved siden av. Velger man en rute, i listen eller i kartet, åpnes den på samme
// plass: hvem som kjører de neste dagene, og stedene i rekkefølge. Tegning og rekkefølge endres i RuteEditor.
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { liveQuery, ruterDatoQuery, stederQuery, turloggQuery } from "../../lib/drift";
import { erGlemt } from "../../lib/live";
import { orgQuery } from "../../lib/queries";
import { stedPunkt } from "../../lib/rute";
import { useSnarvei } from "../../lib/snarvei";
import { sesongStart } from "../../lib/timer";
import type { LiveTur } from "../../lib/typer";
import { appRoute, ruterRoute } from "../../router";
import { ErrorText, Laster, PageHeader, Tom } from "../../ui";
import { iDag } from "./RodeRapport";
import { RuteDetalj } from "./RuteDetalj";
import { NyRute, RuteListe } from "./RuteListe";
import { Ruteoversikt } from "./Ruteoversikt";
import { SlettedeRuter } from "./SlettedeRuter";
import { UtenRute } from "./UtenRute";

export function Ruter() {
  const { rute: valgtId, vis } = ruterRoute.useSearch();
  const naviger = useNavigate();
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const leder = org.data?.role === "administrator" || org.data?.role === "driftsleder";
  const ruter = useQuery(ruterDatoQuery(iDag()));
  const steder = useQuery(stederQuery);
  const live = useQuery({ ...liveQuery, enabled: leder });
  const turer = useQuery({ ...turloggQuery(sesongStart(), iDag()), enabled: leder });

  const aktive = useMemo(() => (ruter.data ?? []).filter((r) => !r.archived), [ruter.data]);
  const stedkart = useMemo(() => new Map((steder.data ?? []).map((s) => [s.id, s])), [steder.data]);
  const utenRute = useMemo(() => {
    const paRute = new Set(aktive.flatMap((r) => r.site_ids));
    return (steder.data ?? []).filter((s) => !s.archived && !paRute.has(s.id));
  }, [aktive, steder.data]);
  const sist = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of turer.data ?? []) if (t.route_id && t.started_at > (m.get(t.route_id) ?? "")) m.set(t.route_id, t.started_at);
    return m;
  }, [turer.data]);
  // Den som eier ruta teller, ikke en kollega som hjelper til.
  const ute = useMemo(() => {
    const m = new Map<string, LiveTur>();
    for (const t of live.data ?? []) if (t.route_id && !t.helps_trip_id && !erGlemt(t)) m.set(t.route_id, t);
    return m;
  }, [live.data]);

  const valgt = aktive.find((r) => r.id === valgtId) ?? null;
  const visUten = vis === "uten-rute";
  const apen = valgt?.id ?? (visUten ? "uten-rute" : null);

  // Raden musa er over, og stedet man har trykket på.
  const [pekt, setPekt] = useState<string | null>(null);
  const [sted, setSted] = useState<string | null>(null);
  const [sok, setSok] = useState("");

  // Listen står der man forlot den når man går tilbake til den. På telefon blar hele siden, ellers bare panelet.
  const panel = useRef<HTMLDivElement>(null);
  const plass = useRef(0);
  const ruller = () => (window.matchMedia("(min-width: 64rem)").matches ? panel.current : panel.current?.closest("main"));
  const ga = (search: { rute?: string; vis?: "uten-rute" }, stedId: string | null = null) => {
    if (!apen) plass.current = ruller()?.scrollTop ?? 0;
    setPekt(null);
    setSted(stedId);
    void naviger({ to: "/ruter", search });
  };
  useLayoutEffect(() => {
    ruller()?.scrollTo(0, apen ? 0 : plass.current);
  }, [apen]);

  useSnarvei("n", () => leder && naviger({ to: "/ruter/$id", params: { id: "ny" } }));
  const tilbake = useRef(() => {});
  tilbake.current = () => apen && ga({});
  useEffect(() => {
    const tast = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !(e.target as HTMLElement | null)?.closest("input, [role=alertdialog], dialog")) tilbake.current();
    };
    window.addEventListener("keydown", tast);
    return () => window.removeEventListener("keydown", tast);
  }, []);

  if (ruter.isSuccess && aktive.length === 0)
    return (
      <div className="space-y-5">
        <PageHeader title="Ruter" />
        <Tom ikon="rute" tittel={leder ? "Lag den første ruta" : "Ingen ruter ennå"} handling={leder && <NyRute />}>
          En rute er stedene én sjåfør tar på en tur, i rekkefølge.
        </Tom>
        {leder && <SlettedeRuter />}
      </div>
    );

  const velgSted = (id: string | null) => setSted((s) => (s === id ? null : id));
  return (
    <div className="flex flex-col gap-5 lg:grid lg:h-full lg:min-h-[30rem] lg:grid-cols-[25rem_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] 2xl:grid-cols-[28rem_minmax(0,1fr)]">
      <div ref={panel} className="order-2 min-w-0 lg:order-1 lg:-mx-2 lg:overflow-y-auto lg:px-2">
        <ErrorText>{ruter.error?.message ?? steder.error?.message}</ErrorText>
        {ruter.isPending || steder.isPending || org.isPending || live.isLoading ? (
          <Laster />
        ) : valgt ? (
          <RuteDetalj
            key={valgt.id}
            rute={valgt}
            ruter={aktive}
            steder={stedkart}
            utenRute={utenRute}
            tur={ute.get(valgt.id)}
            sist={leder ? sist.get(valgt.id) : undefined}
            leder={leder}
            apentSted={sted}
            onSted={velgSted}
            tilbake={() => ga({})}
          />
        ) : visUten ? (
          <UtenRute uten={utenRute} ruter={aktive} steder={stedkart} leder={leder} apentSted={sted} onSted={velgSted} onPek={setPekt} tilbake={() => ga({})} />
        ) : (
          <RuteListe
            ruter={aktive}
            steder={stedkart}
            ute={ute}
            sist={sist}
            // Andre enn ledere får bare sine egne turer, og da stemmer ikke «sist kjørt».
            turerKlare={leder && turer.isSuccess}
            antallUten={leder ? utenRute.length : 0}
            leder={leder}
            sok={sok}
            setSok={setSok}
            pekt={pekt}
            onPek={setPekt}
            onVelg={(id) => ga({ rute: id })}
            onUten={() => ga({ vis: "uten-rute" })}
          />
        )}
      </div>
      <Ruteoversikt
        className="order-1 h-60 shrink-0 sm:h-80 lg:order-2 lg:h-auto"
        klar={ruter.isSuccess && steder.isSuccess}
        ruter={aktive}
        steder={stedkart}
        utenRute={utenRute}
        valgt={valgt}
        visUten={visUten}
        tur={valgt ? ute.get(valgt.id) : undefined}
        pekt={pekt}
        onPek={setPekt}
        apentSted={sted && stedPunkt(stedkart.get(sted)) ? sted : null}
        onRute={(id, stedId) => (id === valgt?.id ? setSted(stedId) : ga({ rute: id }, stedId))}
        onUten={(stedId) => (visUten ? setSted(stedId) : ga({ vis: "uten-rute" }, stedId))}
      />
    </div>
  );
}
