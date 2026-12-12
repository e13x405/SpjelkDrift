// Det som venter på driftsleder: forfalte oppgaver, åpne avvik og timer som ikke er godkjent. Hver rute er en lenke.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { avvikQuery, forfalt, oppgaverQuery } from "../../lib/kjerne";
import { isoDato, mandag, plussDager, timerQuery, varighet } from "../../lib/timer";

export function Oppfolging({ timer }: { timer: boolean }) {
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
      {timer && (
        <Rute
          til="/timer"
          navn="Timer å godkjenne"
          verdi={timene.data ? String(venter.length) : "–"}
          under={venter.length ? varighet(venter.reduce((s, t) => s + t.minutes, 0)) : "Alt er godkjent"}
          tone={venter.length ? "warn" : undefined}
        />
      )}
    </>
  );
}

function Rute({ til, navn, verdi, under, tone }: { til: string; navn: string; verdi: string; under: string; tone?: "crit" | "warn" }) {
  return (
    <Link to={til} className="flex min-w-44 flex-1 flex-col gap-1 rounded-card border border-line bg-surface px-4.5 py-4 hover:bg-raised">
      <div className="text-[13px] text-muted">{navn}</div>
      <div className="tall text-[26px] font-extrabold">{verdi}</div>
      <div className={"text-sm " + (tone === "crit" ? "font-semibold text-crit" : tone === "warn" ? "font-semibold text-warn" : "text-muted")}>{under}</div>
    </Link>
  );
}
