// Det som venter på driftsleder: forfalte oppgaver, åpne avvik, HMS-hendelser og timer som ikke er godkjent. Hver rute er en lenke.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { utloperQuery } from "../../lib/fdv";
import { avvikQuery, forfalt, hendelserQuery, oppgaverQuery } from "../../lib/kjerne";
import { maskinerQuery } from "../../lib/maskiner";
import { orgQuery } from "../../lib/queries";
import { appRoute } from "../../router";
import { isoDato, mandag, plussDager, timerQuery, varighet } from "../../lib/timer";

export function Oppfolging({ timer }: { timer: boolean }) {
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const hms = !!org.data?.modules.some((m) => m.module === "hms" && m.enabled);
  const hendelser = useQuery({ ...hendelserQuery("apen"), enabled: hms });
  const utenTiltak = (hendelser.data ?? []).filter((h) => !h.measures).length;
  const maskiner = useQuery(maskinerQuery);
  const maskinFrist = (maskiner.data ?? []).filter((m) => m.service_status !== "ok" || m.eu_status !== "ok");
  const maskinForfalt = maskinFrist.filter((m) => m.service_status === "forfalt" || m.eu_status === "forfalt").length;
  const oppgaver = useQuery(oppgaverQuery());
  const avvik = useQuery(avvikQuery());
  // Timer fra forrige og denne uka, så det som ble glemt sist uke også synes.
  const fra = isoDato(plussDager(mandag(new Date()), -7));
  const til = isoDato(plussDager(mandag(new Date()), 6));
  const timene = useQuery({ ...timerQuery(fra, til), enabled: timer });

  const forfalte = (oppgaver.data ?? []).filter((o) => forfalt(o.due_date)).length;
  const idag = (oppgaver.data ?? []).filter((o) => o.due_date === isoDato(new Date())).length;
  const apneAvvik = avvik.data ?? [];
  const hoye = apneAvvik.filter((a) => a.severity === "hoy").length;
  const venter = (timene.data ?? []).filter((t) => t.status !== "godkjent");
  const utloper = useQuery(utloperQuery(60));
  const forst = [...(utloper.data ?? [])].sort((a, b) => (a.valid_until ?? "").localeCompare(b.valid_until ?? ""))[0];
  const utlopte = (utloper.data ?? []).filter((d) => d.valid_until && d.valid_until < new Date().toLocaleDateString("sv-SE")).length;

  return (
    <>
      <Rute
        til="/oppgaver"
        navn="Oppgaver"
        verdi={oppgaver.data ? String(oppgaver.data.length) : "–"}
        under={forfalte ? `${forfalte} forfalt` : idag ? `${idag} med frist i dag` : "Ingen forfalt"}
        tone={forfalte ? "crit" : undefined}
      />
      <Rute
        til="/avvik"
        navn="Åpne avvik"
        verdi={avvik.data ? String(apneAvvik.length) : "–"}
        under={hoye ? `${hoye} med høy alvorlighet` : apneAvvik.length ? "Ingen høy" : "Alt i orden"}
        tone={hoye ? "crit" : undefined}
      />
      {hms && !!hendelser.data?.length && (
        <Rute
          til="/hms"
          navn="HMS-hendelser"
          verdi={String(hendelser.data.length)}
          under={utenTiltak ? `${utenTiltak} mangler tiltak` : "Tiltak er satt"}
          tone={utenTiltak ? "warn" : undefined}
        />
      )}
      {maskinFrist.length > 0 && (
        <Rute
          til="/maskiner"
          navn="Maskiner"
          verdi={String(maskinFrist.length)}
          under={maskinForfalt ? `${maskinForfalt} har passert service eller EU-kontroll` : "Snart service eller EU-kontroll"}
          tone={maskinForfalt ? "crit" : "warn"}
        />
      )}
      {timer && (
        <Rute
          til="/timer"
          navn="Timer å godkjenne"
          verdi={timene.data ? String(venter.length) : "–"}
          under={venter.length ? varighet(venter.reduce((s, t) => s + t.minutes, 0)) : "Alt er godkjent"}
          tone={venter.length ? "warn" : undefined}
        />
      )}
      {forst && (
        <Rute
          til="/steder/$id"
          params={{ id: forst.site_id }}
          navn="Dokumenter som går ut"
          verdi={String(utloper.data!.length)}
          under={utlopte ? `${utlopte} har gått ut` : `Først: ${forst.title}, ${forst.site_name}`}
          tone={utlopte ? "crit" : "warn"}
        />
      )}
    </>
  );
}

function Rute({ til, params, navn, verdi, under, tone }: { til: string; params?: Record<string, string>; navn: string; verdi: string; under: string; tone?: "crit" | "warn" }) {
  return (
    <Link to={til} params={params as never} className="flex min-w-36 flex-1 flex-col gap-1 rounded-card sm:min-w-44 border border-line bg-surface px-4.5 py-4 hover:bg-raised">
      <div className="text-[13px] text-muted">{navn}</div>
      <div className="tall text-[26px] font-extrabold">{verdi}</div>
      <div className={"truncate text-sm " + (tone === "crit" ? "font-semibold text-crit" : tone === "warn" ? "font-semibold text-warn" : "text-muted")}>{under}</div>
    </Link>
  );
}
