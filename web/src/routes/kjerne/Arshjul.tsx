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
  sjekklisterQuery,
  type Intervall,
  type Plan,
} from "../../lib/kjerne";
import { Empty, ErrorText, Field, PageHeader, PrimaryButton, SecondaryButton, TextArea, TextButton } from "../../ui";
import { Velger } from "../../Velger";
import { useSnarvei } from "../../lib/snarvei";

const MANEDER = ["jan", "feb", "mar", "apr", "mai", "jun", "jul", "aug", "sep", "okt", "nov", "des"];

/** Forfall for planen de neste tolv månedene, fra neste forfall. */
function forfallAret(p: Plan): string[] {
  const slutt = leggTil(idag(), 12, "maaned");
  const ut: string[] = [];
  for (let d = p.next_due; d < slutt && ut.length < 400; d = leggTil(d, p.interval_count, p.interval_unit)) ut.push(d);
  return ut;
}

export function Arshjul() {
  const planer = useQuery(planerQuery);
  const [redigerer, setRedigerer] = useState<Plan | "ny" | null>(null);
  const detaljRef = useRullTilValgt<HTMLDivElement>(redigerer);
  useSnarvei("n", () => setRedigerer("ny"));
  useSnarvei("escape", () => setRedigerer(null));
  const [maned, setManed] = useState<number | null>(null);

  // Tolv måneder fra denne, med alle forfall i hver.
  const start = new Date();
  const maneder = useMemo(() => {
    const m = Array.from({ length: 12 }, (_, i) => {
      const d = new Date(start.getFullYear(), start.getMonth() + i, 1);
      return { nokkel: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, navn: MANEDER[d.getMonth()], ar: d.getFullYear(), forfall: [] as { plan: Plan; dato: string }[] };
    });
    for (const p of planer.data ?? []) {
      if (!p.active) continue;
      for (const d of forfallAret(p)) m.find((x) => x.nokkel === d.slice(0, 7))?.forfall.push({ plan: p, dato: d });
    }
    for (const x of m) x.forfall.sort((a, b) => a.dato.localeCompare(b.dato));
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planer.data]);
  const mest = Math.max(1, ...maneder.map((m) => m.forfall.length));
  const vist = maned === null ? null : maneder[maned];

  return (
    <div className="space-y-5">
      <PageHeader title="Årshjul">
        <PrimaryButton className="sm:w-auto" onClick={() => setRedigerer("ny")}>
          <span className="inline-flex items-center gap-2">
            <Ikon navn="pluss" />
            Ny fast oppgave
          </span>
        </PrimaryButton>
      </PageHeader>
      <p className="max-w-2xl text-muted">
        Faste oppgaver som kommer igjen, for eksempel månedskontroll av brannslukkere eller årlig service. Oppgaven dukker opp av seg selv noen
        dager før forfall.
      </p>
      <ErrorText>{planer.error?.message}</ErrorText>

      {/* Tolv måneder: hvor mye som forfaller i hver. Trykk for å se hva. */}
      <div role="list" aria-label="De neste tolv månedene" className="grid grid-cols-6 gap-2 sm:grid-cols-12">
        {maneder.map((m, i) => (
          <button
            key={m.nokkel}
            type="button"
            role="listitem"
            aria-label={`${m.navn} ${m.ar}: ${m.forfall.length} forfall`}
            aria-pressed={maned === i}
            onClick={() => setManed(maned === i ? null : i)}
            className={"flex min-h-24 flex-col justify-end gap-1 rounded-control border p-2 text-left " + (maned === i ? "border-link bg-accent-bg font-medium text-link" : "border-line bg-surface hover:bg-raised")}
          >
            <div className="flex flex-1 items-end">
              <div className="w-full bg-accent-bg" style={{ height: `${(m.forfall.length / mest) * 100}%`, minHeight: m.forfall.length ? 4 : 0 }} />
            </div>
            <span className="text-sm font-semibold">{m.navn}</span>
            <span className="text-xs text-muted">{m.forfall.length || "–"}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-start gap-5">
        <div className="min-w-0 flex-[1_1_380px]">
          {vist ? (
            <section className="overflow-hidden rounded-card bg-surface shadow-card">
              <div className="flex items-center justify-between border-b border-line px-4 py-2">
                <h2 className="font-semibold">
                  Forfall i {vist.navn} {vist.ar}
                </h2>
                <TextButton onClick={() => setManed(null)}>Vis alle faste oppgaver</TextButton>
              </div>
              {vist.forfall.length === 0 ? (
                <p className="px-4 py-3 text-muted">Ingenting forfaller denne måneden.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {vist.forfall.map((f) => (
                    <PlanRad key={f.plan.id + f.dato} plan={f.plan} dato={f.dato} onVelg={() => setRedigerer(f.plan)} />
                  ))}
                </ul>
              )}
            </section>
          ) : planer.data?.length === 0 ? (
            <Empty>Ingen faste oppgaver ennå.</Empty>
          ) : (
            <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface shadow-card">
              {[...(planer.data ?? [])]
                .sort((a, b) => Number(b.active) - Number(a.active) || a.next_due.localeCompare(b.next_due))
                .map((p) => (
                  <PlanRad key={p.id} plan={p} onVelg={() => setRedigerer(p)} />
                ))}
            </ul>
          )}
        </div>
        {redigerer && (
          <div ref={detaljRef} className="min-w-0 flex-[1_1_380px] rounded-card bg-surface shadow-card p-5 lg:max-w-xl">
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
              className={"min-h-12 rounded-control border px-4 text-text " + (enhet === v.verdi ? "border-link bg-accent-bg font-medium text-link" : "border-line bg-surface hover:bg-raised")}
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
