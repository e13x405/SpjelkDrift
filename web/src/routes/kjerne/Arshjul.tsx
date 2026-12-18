// Årshjul: faste oppgaver som kommer igjen (hver måned, hvert år …). Oppgavene lages av seg selv før forfall.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type FormEvent } from "react";
import { useRullTilValgt } from "../../lib/rull";
import { Ikon } from "../../ikoner";
import { stederQuery } from "../../lib/drift";
import {
  brukereQuery,
  brukerValg,
  dato,
  idag,
  intervallTekst,
  intervallValg,
  lagrePlan,
  leggTil,
  objekterQuery,
  planerQuery,
  arshjulQuery,
  sjekklisterQuery,
  type Arspost,
  type Arsrad,
  type Intervall,
  type Plan,
} from "../../lib/kjerne";
import { Empty, ErrorText, Field, Laster, PageHeader, PrimaryButton, SecondaryButton, TextArea, TextButton } from "../../ui";
import { Segmenter, Velger } from "../../Velger";
import { useNavigate } from "@tanstack/react-router";
import { useSnarvei } from "../../lib/snarvei";
import { SideFilter } from "../Toppmeny";

const MANEDER = ["jan", "feb", "mar", "apr", "mai", "jun", "jul", "aug", "sep", "okt", "nov", "des"];

type Filter = "alle" | "brannvern" | "vedlikehold" | "sesongdrift";
const FILTER: { verdi: Filter; navn: string }[] = [
  { verdi: "alle", navn: "Alle" },
  { verdi: "brannvern", navn: "Brannvern" },
  { verdi: "vedlikehold", navn: "Vedlikehold" },
  { verdi: "sesongdrift", navn: "Sesong" },
];

const STATUS: Record<Arspost["status"], string> = { utfort: "Utført", forfalt: "Forfalt", planlagt: "Planlagt" };

/** Prikk for en post: fylt grønn = utført, fylt rød = forfalt, hul = planlagt. */
function Prikk({ status }: { status: Arspost["status"] }) {
  return (
    <span
      aria-hidden
      className={
        "inline-block h-2.5 w-2.5 shrink-0 rounded-full border-2 " +
        (status === "utfort" ? "border-ok bg-ok" : status === "forfalt" ? "border-crit bg-crit" : "border-muted")
      }
    />
  );
}

export function Arshjul() {
  const navigate = useNavigate();
  const [ar, setAr] = useState(() => new Date().getFullYear());
  const aret = useQuery(arshjulQuery(ar));
  const planer = useQuery(planerQuery);
  const [filter, setFilter] = useState<Filter>("alle");
  const [celle, setCelle] = useState<{ rad: string; maned: number } | null>(null);
  const [redigerer, setRedigerer] = useState<Plan | "ny" | null>(null);
  const [visPlaner, setVisPlaner] = useState(false);
  const detaljRef = useRullTilValgt<HTMLDivElement>(redigerer ?? celle);
  useSnarvei("n", () => setRedigerer("ny"));
  useSnarvei("escape", () => {
    setRedigerer(null);
    setCelle(null);
  });

  const radNokkel = (r: Arsrad) => r.site_id ?? "uten-sted";
  const rader = useMemo(
    () =>
      (aret.data?.rows ?? [])
        .map((r) => ({ ...r, entries: r.entries.filter((e) => filter === "alle" || e.module === filter) }))
        .filter((r) => r.entries.length > 0),
    [aret.data, filter],
  );
  const iManed = (r: Arsrad, m: number) => r.entries.filter((e) => Number(e.date.slice(5, 7)) === m + 1);
  const valgtRad = celle ? rader.find((r) => radNokkel(r) === celle.rad) : undefined;
  const iar = new Date().getFullYear();
  const denneManed = ar === iar ? new Date().getMonth() : -1;
  const tall = { utfort: 0, forfalt: 0, planlagt: 0 };
  for (const r of rader) for (const e of r.entries) tall[e.status]++;

  function apne(e: Arspost, r: Arsrad) {
    if (e.kind === "kontroll" && r.site_id) {
      void navigate({ to: "/steder/$id/bygget", params: { id: r.site_id } });
      return;
    }
    const plan = planer.data?.find((p) => p.id === e.plan_id);
    if (plan) setRedigerer(plan);
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Årshjul">
        <SideFilter />
        <PrimaryButton className="sm:w-auto" onClick={() => setRedigerer("ny")}>
          <span className="inline-flex items-center gap-2">
            <Ikon navn="pluss" />
            Ny fast oppgave
          </span>
        </PrimaryButton>
      </PageHeader>
      <p className="max-w-2xl text-muted">
        Alt som skal gjøres fast på stedene i året. Kontrollen av utstyret i byggene kommer av seg selv fra intervallet på utstyrstypene. Faste
        oppgaver dukker opp i appen noen dager før forfall.
      </p>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <button type="button" aria-label="Året før" onClick={() => { setAr(ar - 1); setCelle(null); }} className="grid min-h-12 min-w-12 place-items-center rounded-control hover:bg-raised">
            <Ikon navn="forrige" />
          </button>
          <span className="tall min-w-16 text-center text-lg font-semibold">{ar}</span>
          <button type="button" aria-label="Året etter" onClick={() => { setAr(ar + 1); setCelle(null); }} className="grid min-h-12 min-w-12 place-items-center rounded-control hover:bg-raised">
            <Ikon navn="neste" />
          </button>
        </div>
        <Segmenter etikett="Vis" valg={FILTER} verdi={filter} onVelg={(f) => { setFilter(f); setCelle(null); }} />
      </div>
      <ErrorText>{aret.error?.message ?? planer.error?.message}</ErrorText>

      {!aret.data ? (
        <Laster rader={4} />
      ) : rader.length === 0 ? (
        <Empty>Ingenting fast {filter === "alle" ? "" : "her "}i {ar}. Legg inn utstyret på et sted under «Bygget», eller lag en fast oppgave.</Empty>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted">
            <span className="inline-flex items-center gap-1.5"><Prikk status="utfort" /> {tall.utfort} utført</span>
            <span className={"inline-flex items-center gap-1.5 " + (tall.forfalt ? "text-crit" : "")}><Prikk status="forfalt" /> {tall.forfalt} forfalt</span>
            <span className="inline-flex items-center gap-1.5"><Prikk status="planlagt" /> {tall.planlagt} planlagt</span>
          </div>
          <div className="overflow-x-auto rounded-card border border-line">
            <table className="w-full min-w-[760px] border-collapse text-sm">
              <thead>
                <tr className="bg-surface text-left text-[13px] text-muted">
                  <th className="sticky left-0 bg-surface px-3 py-2 font-semibold">Sted</th>
                  {MANEDER.map((m, i) => (
                    <th key={m} className={"px-1 py-2 text-center font-semibold " + (i === denneManed ? "text-text" : "")}>{m}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rader.map((r) => (
                  <tr key={radNokkel(r)} className="border-t border-line">
                    <th scope="row" className="sticky left-0 max-w-[220px] truncate bg-bg px-3 py-1 text-left font-medium">{r.site_name}</th>
                    {MANEDER.map((m, i) => {
                      const poster = iManed(r, i);
                      const pa = celle?.rad === radNokkel(r) && celle.maned === i;
                      return (
                        <td key={m} className={"p-0.5 " + (i === denneManed ? "bg-surface" : "")}>
                          {poster.length > 0 && (
                            <button
                              type="button"
                              aria-label={`${r.site_name}, ${m}: ${poster.map((p) => `${p.title} (${STATUS[p.status].toLowerCase()})`).join(", ")}`}
                              aria-pressed={pa}
                              onClick={() => setCelle(pa ? null : { rad: radNokkel(r), maned: i })}
                              className={"flex min-h-12 w-full flex-wrap content-center items-center justify-center gap-1 rounded-control px-1 " + (pa ? "bg-accent-bg" : "hover:bg-raised")}
                            >
                              {poster.slice(0, 4).map((p, j) => <Prikk key={j} status={p.status} />)}
                              {poster.length > 4 && <span className="text-[11px] text-muted">+{poster.length - 4}</span>}
                            </button>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-start gap-5">
        <div className="min-w-0 flex-[1_1_380px] space-y-5">
          {celle && valgtRad && (
            <section className="overflow-hidden rounded-card bg-surface">
              <div className="flex items-center justify-between border-b border-line px-4 py-2">
                <h2 className="font-semibold">
                  {valgtRad.site_name} · {MANEDER[celle.maned]} {ar}
                </h2>
                <TextButton onClick={() => setCelle(null)}>Lukk</TextButton>
              </div>
              <ul className="divide-y divide-line">
                {iManed(valgtRad, celle.maned).map((e, i) => (
                  <li key={i}>
                    <button type="button" onClick={() => apne(e, valgtRad)} className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left hover:bg-raised">
                      <Prikk status={e.status} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{e.title}</span>
                        <span className={"block text-sm " + (e.status === "forfalt" ? "text-crit" : "text-muted")}>
                          {STATUS[e.status]} · {dato(e.date)}
                          {e.kind === "kontroll" ? " · åpne bygget" : ""}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="space-y-2">
            <button type="button" onClick={() => setVisPlaner(!visPlaner)} aria-expanded={visPlaner} className="flex min-h-12 items-center gap-2 font-semibold">
              Faste oppgaver ({planer.data?.length ?? 0})
              <span className="text-sm font-normal text-link">{visPlaner ? "Skjul" : "Vis"}</span>
            </button>
            {visPlaner &&
              (planer.data?.length === 0 ? (
                <Empty>Ingen faste oppgaver ennå.</Empty>
              ) : (
                <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
                  {[...(planer.data ?? [])]
                    .sort((a, b) => Number(b.active) - Number(a.active) || a.next_due.localeCompare(b.next_due))
                    .map((p) => (
                      <PlanRad key={p.id} plan={p} onVelg={() => setRedigerer(p)} />
                    ))}
                </ul>
              ))}
          </section>
        </div>
        {redigerer && (
          <div ref={detaljRef} className="min-w-0 flex-[1_1_380px] rounded-card bg-surface p-5 lg:max-w-xl">
            <PlanSkjema key={redigerer === "ny" ? "ny" : redigerer.id} plan={redigerer === "ny" ? null : redigerer} ferdig={() => setRedigerer(null)} />
          </div>
        )}
      </div>
    </div>
  );
}

function PlanRad({ plan: p, dato: d, onVelg }: { plan: Plan; dato?: string; onVelg: () => void }) {
  return (
    <li>
      <button type="button" onClick={onVelg} className="flex w-full min-h-12 items-start gap-3 px-4 py-3 text-left hover:bg-raised">
        <div className="min-w-0 flex-1">
          <div className={"truncate font-semibold " + (p.active ? "" : "text-muted")}>{p.title}</div>
          <div className="truncate text-sm text-muted">
            {[intervallTekst(p.interval_count, p.interval_unit), p.site_name, p.object_name, p.template_name, p.assigned_name].filter(Boolean).join(" · ")}
          </div>
        </div>
        <div className="shrink-0 text-right text-sm">
          {p.active ? (
            <>
              <div className="font-semibold">{dato(d ?? p.next_due)}</div>
              {!d && <div className="text-xs text-muted">neste forfall</div>}
            </>
          ) : (
            <span className="text-muted">Satt på pause</span>
          )}
        </div>
      </button>
    </li>
  );
}

function PlanSkjema({ plan, ferdig }: { plan: Plan | null; ferdig: () => void }) {
  const queryClient = useQueryClient();
  const steder = useQuery(stederQuery);
  const objekter = useQuery(objekterQuery);
  const maler = useQuery(sjekklisterQuery);
  const brukere = useQuery(brukereQuery);
  const [tittel, setTittel] = useState(plan?.title ?? "");
  const [sted, setSted] = useState(plan?.site_id ?? "");
  const [objekt, setObjekt] = useState(plan?.object_id ?? "");
  const [mal, setMal] = useState(plan?.template_id ?? "");
  const [antall, setAntall] = useState(String(plan?.interval_count ?? 1));
  const [enhet, setEnhet] = useState<Intervall>(plan?.interval_unit ?? "maaned");
  const [neste, setNeste] = useState(plan?.next_due ?? idag());
  const [forvarsel, setForvarsel] = useState(String(plan?.lead_days ?? 7));
  const [tildelt, setTildelt] = useState(plan?.assigned_to ?? "");
  const [beskrivelse, setBeskrivelse] = useState(plan?.description ?? "");

  const stedvalg = useMemo(() => (steder.data ?? []).filter((s) => !s.archived).map((s) => ({ id: s.id, navn: s.name, detalj: s.address ?? undefined })), [steder.data]);
  const objektvalg = useMemo(
    () => (objekter.data ?? []).filter((o) => !o.archived && (!sted || o.site_id === sted)).map((o) => ({ id: o.id, navn: o.name, detalj: [o.site_name, o.category].filter(Boolean).join(" · ") })),
    [objekter.data, sted],
  );
  const malvalg = useMemo(() => (maler.data ?? []).filter((m) => !m.archived).map((m) => ({ id: m.id, navn: m.name, detalj: `${m.items.length} punkter` })), [maler.data]);
  const personvalg = useMemo(() => brukerValg(brukere.data), [brukere.data]);
  const n = Math.max(1, Number(antall) || 1);

  const lagre = useMutation({
    meta: { melding: (aktiv) => (aktiv ? "Den faste oppgaven er lagret" : "Den faste oppgaven er satt på pause") },
    mutationFn: (active: boolean) =>
      lagrePlan(plan?.id ?? null, {
        title: tittel.trim(),
        site_id: sted || null,
        object_id: objekt || null,
        template_id: mal || null,
        interval_count: n,
        interval_unit: enhet,
        next_due: neste,
        lead_days: Math.max(0, Number(forvarsel) || 0),
        assigned_to: tildelt || null,
        description: beskrivelse.trim() || null,
        active,
        module: plan?.module ?? null,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: planerQuery.queryKey });
      void queryClient.invalidateQueries({ queryKey: ["arshjul"] });
      // Planen kan ha laget en oppgave med en gang.
      void queryClient.invalidateQueries({ queryKey: ["oppgaver"] });
      ferdig();
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (tittel.trim() && neste) lagre.mutate(plan?.active ?? true);
  }

  const kommende = [neste, leggTil(neste, n, enhet), leggTil(leggTil(neste, n, enhet), n, enhet)];

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <h2 className="text-xl font-semibold">{plan ? "Endre fast oppgave" : "Ny fast oppgave"}</h2>
      <Field label="Hva skal gjøres" value={tittel} onChange={(e) => setTittel(e.target.value)} required autoFocus={!plan} placeholder="For eksempel Månedskontroll brannslukkere" />
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-24">
          <Field label="Hver" type="number" min={1} max={365} inputMode="numeric" value={antall} onChange={(e) => setAntall(e.target.value)} />
        </div>
        <div role="radiogroup" aria-label="Intervall" className="flex flex-wrap gap-2">
          {intervallValg.map((v) => (
            <button
              key={v.verdi}
              type="button"
              role="radio"
              aria-checked={enhet === v.verdi}
              onClick={() => setEnhet(v.verdi)}
              className={"min-h-12 rounded-control border px-4 text-text " + (enhet === v.verdi ? "border-text bg-bg font-medium" : "border-line bg-bg hover:bg-surface")}
            >
              {n === 1 ? v.navn : v.flertall}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-3">
        <div className="flex-[1_1_160px]">
          <Field label={plan ? "Neste forfall" : "Første forfall"} type="date" value={neste} onChange={(e) => setNeste(e.target.value)} required />
        </div>
        <div className="flex-[1_1_160px]">
          <Field label="Dukker opp dager før" type="number" min={0} max={90} inputMode="numeric" value={forvarsel} onChange={(e) => setForvarsel(e.target.value)} />
        </div>
      </div>
      {neste && <p className="text-sm text-muted">Neste gang: {kommende.map(dato).join(", ")} …</p>}
      <Velger etikett="Sted" husk="sted" tomValg="Uten sted" plassholder="Søk sted" valg={stedvalg} verdi={sted} onVelg={(id) => { setSted(id); setObjekt(""); }} />
      <Velger
        etikett="Objekt"
        husk="objekt"
        tomValg="Uten objekt"
        plassholder="Søk objekt"
        valg={objektvalg}
        verdi={objekt}
        onVelg={(id) => {
          setObjekt(id);
          const o = objekter.data?.find((x) => x.id === id);
          if (o && !sted) setSted(o.site_id);
        }}
      />
      <Velger etikett="Sjekkliste" husk="sjekkliste" tomValg="Uten sjekkliste" plassholder="Søk sjekkliste" valg={malvalg} verdi={mal} onVelg={setMal} />
      <Velger etikett="Tildelt" husk="person" tomValg="Ikke fordelt" plassholder="Søk person" valg={personvalg} verdi={tildelt} onVelg={setTildelt} />
      <TextArea label="Beskrivelse (valgfritt)" value={beskrivelse} onChange={(e) => setBeskrivelse(e.target.value)} />
      {plan?.last_completed_at && <p className="text-sm text-muted">Sist utført {dato(plan.last_completed_at)}.</p>}
      <ErrorText>{lagre.error?.message}</ErrorText>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={!tittel.trim() || !neste || lagre.isPending} className="sm:w-auto">
          Lagre
        </PrimaryButton>
        <SecondaryButton className="h-14" onClick={ferdig}>
          Avbryt
        </SecondaryButton>
        {plan && (
          <TextButton onClick={() => lagre.mutate(!plan.active)} disabled={lagre.isPending}>
            {plan.active ? "Sett på pause" : "Start igjen"}
          </TextButton>
        )}
      </div>
    </form>
  );
}
