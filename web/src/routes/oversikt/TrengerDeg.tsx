// «Trenger deg»: bare det som venter på driftsleder (utkall uten svar, forfalte oppgaver, avvik, HMS-hendelser,
// maskiner, timer og dokumenter). Det som er i orden vises ikke. Tom liste betyr at alt er i orden.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { Apper } from "../../lib/apper";
import { utloperQuery } from "../../lib/fdv";
import { arshjulQuery, avvikQuery, forfalt, hendelserQuery, oppgaverQuery } from "../../lib/kjerne";
import { maskinerQuery } from "../../lib/maskiner";
import { orgQuery } from "../../lib/queries";
import { appRoute } from "../../router";
import { isoDato, mandag, plussDager, timerQuery, varighet } from "../../lib/timer";
import { utkallOverskrift, utkallRader } from "@spjelkdrift/api";
import { utkallQuery } from "../../lib/utkall";

export function TrengerDeg({ timer: timerPa, sesongdrift = false, apper }: { timer: boolean; sesongdrift?: boolean; apper: Apper }) {
  // Bare det som hører til appene bedriften har kjøpt: Bygg (oppgaver, avvik, kontroll, dokumenter, HMS), Penger (timer) og Mannskap (maskiner).
  const { bygg, penger, mannskap } = apper;
  const timer = timerPa && penger;
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const hms = !!org.data?.modules.some((m) => m.module === "hms" && m.enabled);
  const hendelser = useQuery({ ...hendelserQuery("apen"), enabled: hms && bygg });
  const utenTiltak = (hendelser.data ?? []).filter((h) => !h.measures).length;
  const maskiner = useQuery({ ...maskinerQuery, enabled: mannskap });
  const maskinFrist = (maskiner.data ?? []).filter((m) => m.service_status !== "ok" || m.eu_status !== "ok");
  const maskinForfalt = maskinFrist.filter((m) => m.service_status === "forfalt" || m.eu_status === "forfalt").length;
  const oppgaver = useQuery({ ...oppgaverQuery(), enabled: bygg });
  // Kontroll av utstyret som har passert datoen.
  const aret = useQuery({ ...arshjulQuery(new Date().getFullYear()), enabled: bygg });
  const forfalteKontroller = (aret.data?.rows ?? []).reduce(
    (n, r) => n + r.entries.filter((e) => e.kind === "kontroll" && e.status === "forfalt").length,
    0,
  );
  const avvik = useQuery({ ...avvikQuery(), enabled: bygg });
  // Timer fra forrige og denne uka, så det som ble glemt sist uke også synes.
  const fra = isoDato(plussDager(mandag(new Date()), -7));
  const til = isoDato(plussDager(mandag(new Date()), 6));
  const timene = useQuery({ ...timerQuery(fra, til), enabled: timer });

  const forfalte = (oppgaver.data ?? []).filter((o) => forfalt(o.due_date)).length;
  const idag = (oppgaver.data ?? []).filter((o) => o.due_date === isoDato(new Date())).length;
  const apneAvvik = avvik.data ?? [];
  const hoye = apneAvvik.filter((a) => a.severity === "hoy").length;
  const venter = (timene.data ?? []).filter((t) => t.status !== "godkjent");
  const utloper = useQuery({ ...utloperQuery(60), enabled: bygg });
  // Utkall der en rute mangler sjåfør, eller noen ikke svarer.
  const utkall = useQuery({
    ...utkallQuery(isoDato(plussDager(new Date(), -1))),
    enabled: sesongdrift,
  });
  const trengerSvar = (utkall.data ?? [])
    .filter((u) => u.active)
    .map((u) => ({ rader: utkallRader(u) }))
    .filter((x) => x.rader.some((r) => r.haster || r.tilstand === "venter"));
  const forst = [...(utloper.data ?? [])].sort((a, b) => (a.valid_until ?? "").localeCompare(b.valid_until ?? ""))[0];
  const utlopte = (utloper.data ?? []).filter((d) => d.valid_until && d.valid_until < new Date().toLocaleDateString("sv-SE")).length;

  const rader: RadData[] = [
    ...trengerSvar.map(({ rader }) => ({
      til: "/utkall",
      navn: `Utkall: ${utkallOverskrift(rader)}`,
      under: rader
        .filter((r) => r.haster || r.tilstand === "venter")
        .map((r) => `${r.rute ?? r.sjafor}: ${r.tekst.toLocaleLowerCase("nb")}`)
        .join(", "),
      handling: "Se svar",
      tone: "warn" as const,
    })),
    ...(forfalte
      ? [
          {
            til: "/oppgaver",
            navn: `${forfalte} ${forfalte === 1 ? "oppgave" : "oppgaver"} har passert fristen`,
            under: idag ? `${idag} til med frist i dag` : "Fordel eller flytt fristen",
            handling: "Se",
            tone: "crit" as const,
          },
        ]
      : []),
    ...(!forfalte && idag
      ? [
          {
            til: "/oppgaver",
            navn: `${idag} ${idag === 1 ? "oppgave" : "oppgaver"} med frist i dag`,
            under: "Sjekk at noen har dem",
            handling: "Se",
          },
        ]
      : []),
    ...(forfalteKontroller
      ? [
          {
            til: "/kontroll",
            navn: `${forfalteKontroller} ${forfalteKontroller === 1 ? "kontroll" : "kontroller"} av utstyret er forfalt`,
            under: "Start kontrollen i appen under Nå",
            handling: "Se byggene",
            tone: "crit" as const,
          },
        ]
      : []),
    ...(apneAvvik.length
      ? [
          {
            til: "/avvik",
            navn: `${apneAvvik.length} åpne avvik`,
            under: hoye ? `${hoye} med høy alvorlighet` : "Ingen med høy alvorlighet",
            handling: "Følg opp",
            tone: hoye ? ("crit" as const) : undefined,
          },
        ]
      : []),
    ...(hms && utenTiltak
      ? [
          {
            til: "/hms",
            navn: `${utenTiltak} uønskede hendelser uten tiltak`,
            under: "Sett tiltak og lukk",
            handling: "Følg opp",
            tone: "warn" as const,
          },
        ]
      : []),
    ...(timer && venter.length
      ? [
          {
            til: "/timer",
            navn: `${venter.length} timeføringer venter`,
            under: `${varighet(venter.reduce((s, t) => s + t.minutes, 0))} denne og forrige uke`,
            handling: "Godkjenn",
            tone: "warn" as const,
          },
        ]
      : []),
    ...(maskinFrist.length
      ? [
          {
            til: "/maskiner",
            navn: `${maskinFrist.length} ${maskinFrist.length === 1 ? "maskin trenger" : "maskiner trenger"} service eller EU-kontroll`,
            under: maskinForfalt ? `${maskinForfalt} har passert fristen` : "Snart frist",
            handling: "Se",
            tone: maskinForfalt ? ("crit" as const) : ("warn" as const),
          },
        ]
      : []),
    ...(forst
      ? [
          {
            til: "/steder/$id",
            params: { id: forst.site_id },
            navn: `${utloper.data!.length} dokumenter går snart ut`,
            under: utlopte ? `${utlopte} har gått ut` : `Først: ${forst.title}, ${forst.site_name}`,
            handling: "Se",
            tone: utlopte ? ("crit" as const) : ("warn" as const),
          },
        ]
      : []),
  ];

  return (
    <section className="flex flex-col rounded-card bg-surface px-5 py-4">
      <h2 className="text-lg font-semibold">Trenger deg</h2>
      {rader.length === 0 ? (
        <p className="py-4 text-muted">Ingenting venter på deg. Alt er i orden.</p>
      ) : (
        <ul className="divide-y divide-line">
          {rader.map((r) => (
            <Rad key={r.navn} {...r} />
          ))}
        </ul>
      )}
    </section>
  );
}

interface RadData {
  til: string;
  params?: Record<string, string>;
  navn: string;
  under: string;
  handling: string;
  tone?: "crit" | "warn";
}

function Rad({ til, params, navn, under, handling, tone }: RadData) {
  return (
    <li>
      <Link to={til} params={params as never} className="flex min-h-12 items-center justify-between gap-3 py-3 hover:bg-raised">
        <div className="min-w-0">
          <div className="font-semibold">{navn}</div>
          <div className={"text-sm " + (tone === "crit" ? "font-semibold text-crit" : tone === "warn" ? "text-warn" : "text-muted")}>
            {under}
          </div>
        </div>
        <span className="flex min-h-12 shrink-0 items-center rounded-control border border-line px-3.5 font-semibold">{handling}</span>
      </Link>
    </li>
  );
}
