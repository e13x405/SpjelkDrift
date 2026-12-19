// Bygg › Saker: oppgaver, avvik og hendelser i én liste, sortert etter hva som haster. Nøkkeltall øverst, så
// filtrene, så tabellen i full bredde. Typefilteret er en del av listen, så ingenting flytter seg når man bytter.
// Et trykk på en rad åpner saken på sin egen side.
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState, type ReactNode } from "react";
import { avvikQuery, dato, forfalt, hendelserQuery, oppgaverQuery } from "../../lib/kjerne";
import { orgQuery } from "../../lib/queries";
import { appRoute } from "../../router";
import { Ikon } from "../../ikoner";
import { Badge, Empty, Laster, PageHeader, PrimaryButton, SecondaryButton } from "../../ui";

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

type Status = "apen" | "utfort" | "avbrutt";
const statusValg: { verdi: Status; navn: string }[] = [
  { verdi: "apen", navn: "Åpne" },
  { verdi: "utfort", navn: "Utført" },
  { verdi: "avbrutt", navn: "Avbrutt" },
];

const typeNavn: Record<Type, string> = { oppgave: "Oppgave", avvik: "Avvik", hendelse: "Hendelse" };
const tone: Record<Type, "info" | "crit" | "warn"> = { oppgave: "info", avvik: "crit", hendelse: "warn" };

export function Saker() {
  const { orgId } = appRoute.useRouteContext();
  const navigate = useNavigate();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const hms = !!org.data?.modules.some((m) => m.module === "hms" && m.enabled);
  const [status, setStatus] = useState<Status>("apen");
  const [hvem, setHvem] = useState("");
  const [type, setType] = useState<Type | "alle">("alle");
  // Åpne = åpne og pågående oppgaver, åpne avvik og hendelser. Utført = utførte oppgaver og lukkede avvik og hendelser.
  // Avbrutt finnes bare på oppgaver. Nøkkeltallene bruker alltid de åpne, så de ikke endrer seg med filteret.
  const hold = { placeholderData: keepPreviousData };
  const oppgaver = useQuery({ ...oppgaverQuery(status === "apen" ? undefined : status), ...hold });
  const avvik = useQuery({ ...avvikQuery(status === "utfort" ? "lukket" : "apen"), enabled: status !== "avbrutt", ...hold });
  const hendelser = useQuery({ ...hendelserQuery(status === "utfort" ? "lukket" : "apen"), enabled: hms && status !== "avbrutt", ...hold });
  const apneOppgaver = useQuery(oppgaverQuery(undefined));
  const apneAvvik = useQuery(avvikQuery("apen"));
  const apneHendelser = useQuery({ ...hendelserQuery("apen"), enabled: hms });

  const saker = useMemo<Sak[]>(() => {
    const ut: Sak[] = [];
    for (const o of oppgaver.data ?? [])
      ut.push({ id: o.id, type: "oppgave", tittel: o.title, sted: o.site_name ?? null, hvem: o.assigned_name ?? null, frist: o.due_date ?? null, tid: o.created_at, haster: status === "apen" && forfalt(o.due_date) });
    for (const a of avvik.data ?? [])
      ut.push({ id: a.id, type: "avvik", tittel: a.title, sted: a.site_name ?? null, hvem: a.responsible_name ?? null, frist: a.due_date ?? null, tid: a.reported_at, haster: status === "apen" && (a.severity === "hoy" || forfalt(a.due_date)) });
    for (const h of hendelser.data ?? [])
      ut.push({ id: h.id, type: "hendelse", tittel: h.title, sted: h.site_name ?? null, hvem: h.responsible_name ?? null, frist: h.due_date ?? null, tid: h.reported_at, haster: status === "apen" && (forfalt(h.due_date) || !h.measures) });
    // Det som haster øverst, så nyeste først.
    return ut.sort((a, b) => Number(b.haster) - Number(a.haster) || b.tid.localeCompare(a.tid));
  }, [oppgaver.data, avvik.data, hendelser.data, status]);

  // Tallene øverst: alltid de åpne sakene, uavhengig av filtrene under.
  const tall = useMemo(() => {
    const apne: Sak[] = [
      ...(apneOppgaver.data ?? []).map((o): Sak => ({ id: o.id, type: "oppgave", tittel: o.title, sted: null, hvem: o.assigned_name ?? null, frist: o.due_date ?? null, tid: o.created_at, haster: forfalt(o.due_date) })),
      ...(apneAvvik.data ?? []).map((a): Sak => ({ id: a.id, type: "avvik", tittel: a.title, sted: null, hvem: a.responsible_name ?? null, frist: a.due_date ?? null, tid: a.reported_at, haster: a.severity === "hoy" || forfalt(a.due_date) })),
      ...(apneHendelser.data ?? []).map((h): Sak => ({ id: h.id, type: "hendelse", tittel: h.title, sted: null, hvem: h.responsible_name ?? null, frist: h.due_date ?? null, tid: h.reported_at, haster: forfalt(h.due_date) || !h.measures })),
    ];
    const per: Record<Type, number> = { oppgave: 0, avvik: 0, hendelse: 0 };
    for (const s of apne) per[s.type]++;
    const eldste = apne.reduce<string | null>((m, s) => (m === null || s.tid < m ? s.tid : m), null);
    return {
      totalt: apne.length,
      per,
      haster: apne.filter((s) => s.haster).length,
      utenAnsvarlig: apne.filter((s) => !s.hvem).length,
      eldsteDager: eldste ? Math.max(0, Math.floor((Date.now() - new Date(eldste).getTime()) / 86_400_000)) : null,
      klar: apneOppgaver.isSuccess && apneAvvik.isSuccess,
    };
  }, [apneOppgaver.data, apneAvvik.data, apneHendelser.data, apneOppgaver.isSuccess, apneAvvik.isSuccess]);

  const personer = useMemo(() => [...new Set(saker.map((s) => s.hvem).filter((h): h is string => !!h))].sort((a, b) => a.localeCompare(b, "nb")), [saker]);
  const iType = saker.filter((s) => type === "alle" || s.type === type);
  const synlige = iType.filter((s) => !hvem || (hvem === "ingen" ? !s.hvem : s.hvem === hvem));
  const antall = (t: Type | "alle") => (t === "alle" ? saker.length : saker.filter((s) => s.type === t).length);
  const typeValg: { verdi: Type | "alle"; navn: string }[] = [
    { verdi: "alle", navn: "Alle" },
    { verdi: "oppgave", navn: "Oppgaver" },
    { verdi: "avvik", navn: "Avvik" },
    ...(hms ? [{ verdi: "hendelse" as const, navn: "Hendelser" }] : []),
  ];
  const laster = oppgaver.isPending || (status !== "avbrutt" && avvik.isPending);
  const til = (s: Sak) => (s.type === "oppgave" ? "/oppgaver" : s.type === "avvik" ? "/avvik" : "/hms");

  return (
    <div className="space-y-5">
      <PageHeader title="Saker">
        <SecondaryButton onClick={() => void navigate({ to: "/avvik", search: { id: "nytt" } })}>Meld avvik</SecondaryButton>
        <PrimaryButton className="sm:w-auto" onClick={() => void navigate({ to: "/oppgaver", search: { id: "ny" } })}>
          <span className="inline-flex items-center gap-2">
            <Ikon navn="pluss" />
            Ny oppgave
          </span>
        </PrimaryButton>
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Flis navn="Åpne saker" verdi={tall.klar ? String(tall.totalt) : "–"}>
          <Fordeling per={tall.per} totalt={tall.totalt} hms={hms} />
        </Flis>
        <Flis navn="Haster" verdi={tall.klar ? String(tall.haster) : "–"} tone={tall.haster > 0 ? "crit" : undefined} under="Over fristen, høy alvorlighet eller uten tiltak" />
        <Flis navn="Uten ansvarlig" verdi={tall.klar ? String(tall.utenAnsvarlig) : "–"} under="Ingen er satt på saken" />
        <Flis navn="Eldste åpne" verdi={tall.eldsteDager === null ? "–" : String(tall.eldsteDager)} enhet={tall.eldsteDager === null ? undefined : tall.eldsteDager === 1 ? "dag" : "dager"} under="Siden den kom inn" />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label="Type" className="flex gap-1 rounded-control border border-line bg-surface p-1">
          {typeValg.map((v) => (
            <Knapp key={v.verdi} valgt={type === v.verdi} onClick={() => setType(v.verdi)}>
              {v.navn} <span className="tall text-muted">{antall(v.verdi)}</span>
            </Knapp>
          ))}
        </div>
        <div role="group" aria-label="Status" className="flex gap-1 rounded-control border border-line bg-surface p-1">
          {statusValg.map((v) => (
            <Knapp key={v.verdi} valgt={status === v.verdi} onClick={() => setStatus(v.verdi)}>
              {v.navn}
            </Knapp>
          ))}
        </div>
        <label className="ml-auto flex items-center gap-2 text-sm text-muted">
          Hvem
          <select value={hvem} onChange={(e) => setHvem(e.target.value)} className="min-h-12 w-48 rounded-control border border-line bg-surface px-3 text-text">
            <option value="">Alle</option>
            <option value="ingen">Ingen valgt</option>
            {personer.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Fast minstehøyde, så siden ikke hopper når listen blir kort eller tom. */}
      <div className="min-h-96">
        {laster ? (
          <Laster />
        ) : synlige.length === 0 ? (
          <Empty>{status === "apen" && !hvem && type === "alle" ? "Ingen åpne saker. Alt er i orden." : "Ingen saker her."}</Empty>
        ) : (
          <div className="overflow-hidden rounded-card border border-line">
            <div className="hidden items-center gap-x-4 border-b border-line bg-surface px-4 py-2 text-xs font-medium text-muted md:flex">
              <span className="w-24 shrink-0">Type</span>
              <span className="min-w-0 flex-1">Sak</span>
              <span className="w-56 shrink-0">Sted</span>
              <span className="w-40 shrink-0">Hvem</span>
              <span className="w-28 shrink-0 text-right">Frist</span>
            </div>
            <ul className="divide-y divide-line">
              {synlige.map((s) => (
                <li key={s.type + s.id}>
                  <Link to={til(s)} search={{ id: s.id }} className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-raised">
                    <span className="w-24 shrink-0">
                      <Badge tone={tone[s.type]}>{typeNavn[s.type]}</Badge>
                    </span>
                    <span className="min-w-0 flex-1 basis-56 font-semibold">{s.tittel}</span>
                    <span className="w-56 shrink-0 truncate text-sm text-muted">{s.sted ?? ""}</span>
                    <span className="w-40 shrink-0 truncate text-sm text-muted">{s.hvem ?? ""}</span>
                    <span className={"w-28 shrink-0 text-right text-sm " + (s.haster ? "font-semibold text-crit" : "text-muted")}>
                      {s.frist ? (forfalt(s.frist) ? "Over fristen" : dato(s.frist)) : ""}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

function Knapp({ valgt, onClick, children }: { valgt: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={valgt}
      onClick={onClick}
      className={"min-h-10 whitespace-nowrap rounded-control px-4 text-sm " + (valgt ? "bg-accent-bg font-semibold text-link" : "text-muted hover:bg-raised")}
    >
      {children}
    </button>
  );
}

function Flis({ navn, verdi, enhet, under, tone, children }: { navn: string; verdi: string; enhet?: string; under?: string; tone?: "crit"; children?: ReactNode }) {
  return (
    <div className="flex min-h-32 flex-col rounded-card bg-surface p-4">
      <div className="text-sm text-muted">{navn}</div>
      <div className="tall mt-1 flex items-baseline gap-1.5">
        <span className={"text-3xl font-semibold " + (tone === "crit" ? "text-crit" : "")}>{verdi}</span>
        {enhet && <span className="text-sm text-muted">{enhet}</span>}
      </div>
      {under && <div className="mt-auto pt-2 text-xs text-muted">{under}</div>}
      {children}
    </div>
  );
}

/** Stolpe delt etter type, med forklaring under. */
function Fordeling({ per, totalt, hms }: { per: Record<Type, number>; totalt: number; hms: boolean }) {
  const typer = (["oppgave", "avvik", ...(hms ? ["hendelse"] : [])] as Type[]).filter((t) => per[t] > 0 || t !== "hendelse");
  const farge: Record<Type, string> = { oppgave: "bg-link", avvik: "bg-crit", hendelse: "bg-warn" };
  return (
    <div className="mt-auto space-y-2 pt-2">
      <div className="flex h-1.5 overflow-hidden rounded-full bg-raised" aria-hidden>
        {typer.map((t) => (
          <div key={t} className={farge[t]} style={{ width: totalt ? `${(per[t] / totalt) * 100}%` : 0 }} />
        ))}
      </div>
      <div className="tall flex flex-wrap gap-x-3 text-xs text-muted">
        {typer.map((t) => (
          <span key={t}>
            {per[t]} {t === "oppgave" ? "oppgaver" : t === "avvik" ? "avvik" : "hendelser"}
          </span>
        ))}
      </div>
    </div>
  );
}
