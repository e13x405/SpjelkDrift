// Bygg › Saker › Alle: oppgaver, avvik og hendelser i én liste, sortert etter hva som haster. Et trykk på en rad åpner
// saken på sin egen side. Knappene Oppgaver, Avvik og Hendelser i tittellinjen går til hele listen for den typen.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { avvikQuery, dato, forfalt, hendelserQuery, oppgaverQuery } from "../../lib/kjerne";
import { orgQuery } from "../../lib/queries";
import { appRoute } from "../../router";
import { Badge, Empty, Laster, PageHeader } from "../../ui";
import { SideFilter } from "../Toppmeny";

type Type = "oppgave" | "avvik" | "hendelse";
interface Sak {
  id: string;
  type: Type;
  tittel: string;
  sted: string | null;
  hvem: string | null;
  frist: string | null;
  /** Når den kom inn, til sortering. */
  tid: string;
  haster: boolean;
}

const typeNavn: Record<Type, string> = { oppgave: "Oppgave", avvik: "Avvik", hendelse: "Hendelse" };
const tone: Record<Type, "info" | "crit" | "warn"> = { oppgave: "info", avvik: "crit", hendelse: "warn" };

export function Saker() {
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const hms = !!org.data?.modules.some((m) => m.module === "hms" && m.enabled);
  const oppgaver = useQuery(oppgaverQuery());
  const avvik = useQuery(avvikQuery());
  const hendelser = useQuery({ ...hendelserQuery("apen"), enabled: hms });

  const saker = useMemo<Sak[]>(() => {
    const ut: Sak[] = [];
    for (const o of oppgaver.data ?? [])
      ut.push({ id: o.id, type: "oppgave", tittel: o.title, sted: o.site_name ?? null, hvem: o.assigned_name ?? null, frist: o.due_date ?? null, tid: o.created_at, haster: forfalt(o.due_date) });
    for (const a of avvik.data ?? [])
      ut.push({ id: a.id, type: "avvik", tittel: a.title, sted: a.site_name ?? null, hvem: a.responsible_name ?? null, frist: a.due_date ?? null, tid: a.reported_at, haster: a.severity === "hoy" || forfalt(a.due_date) });
    for (const h of hendelser.data ?? [])
      ut.push({ id: h.id, type: "hendelse", tittel: h.title, sted: h.site_name ?? null, hvem: h.responsible_name ?? null, frist: h.due_date ?? null, tid: h.reported_at, haster: forfalt(h.due_date) || !h.measures });
    // Det som haster øverst, så nyeste først.
    return ut.sort((a, b) => Number(b.haster) - Number(a.haster) || b.tid.localeCompare(a.tid));
  }, [oppgaver.data, avvik.data, hendelser.data]);

  const laster = oppgaver.isPending || avvik.isPending;
  const til = (s: Sak) => (s.type === "oppgave" ? "/oppgaver" : s.type === "avvik" ? "/avvik" : "/hms");

  return (
    <div className="max-w-5xl space-y-5">
      <PageHeader title="Saker">
        <SideFilter />
      </PageHeader>
      {laster ? (
        <Laster />
      ) : saker.length === 0 ? (
        <Empty>Ingen åpne saker. Alt er i orden.</Empty>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-card border border-line">
          {saker.map((s) => (
            <li key={s.type + s.id}>
              <Link to={til(s)} search={{ id: s.id }} className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-raised">
                <span className="w-24 shrink-0">
                  <Badge tone={tone[s.type]}>{typeNavn[s.type]}</Badge>
                </span>
                <span className="min-w-0 flex-1 basis-56 font-semibold">{s.tittel}</span>
                <span className="min-w-0 basis-40 truncate text-sm text-muted">{s.sted ?? ""}</span>
                <span className="w-24 truncate text-sm text-muted">{s.hvem ?? ""}</span>
                <span className={"w-28 text-right text-sm " + (s.haster ? "font-semibold text-crit" : "text-muted")}>
                  {s.frist ? (forfalt(s.frist) ? "Over fristen" : dato(s.frist)) : ""}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
