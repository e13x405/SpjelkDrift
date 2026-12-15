// Timer: uka på én skjerm, gruppert per person. Driftsleder retter og godkjenner.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo, useState, type FormEvent } from "react";
import { Ikon } from "../../ikoner";
import { stederQuery } from "../../lib/drift";
import { brukereQuery, brukerValg } from "../../lib/kjerne";
import { orgQuery } from "../../lib/queries";
import { angreGodkjenning, forTime, godkjennTime, isoDato, lastNedTimerCsv, klokke, mandag, plussDager, rettTime, tilIso, timerQuery, ukenummer, varighet, type Time } from "../../lib/timer";
import { appRoute } from "../../router";
import { Badge, Empty, ErrorText, Field, Laster, PageHeader, PrimaryButton, SecondaryButton, Switch, TextArea, TextButton } from "../../ui";
import { Velger } from "../../Velger";
import { FravaerListe, FravaerSkjema } from "./Fravaer";
import { fravaerQuery } from "../../lib/fravaer";
import { arbeidstidQuery, lonnsarterQuery } from "../../lib/lonn";
import { nyId as lagId } from "../../lib/uuid";

const dagTekst = (iso: string) => new Date(iso).toLocaleDateString("nb-NO", { weekday: "short", day: "numeric", month: "short" });
const kort = (d: Date) => d.toLocaleDateString("nb-NO", { day: "numeric", month: "short" });

export function Timer() {
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const leder = org.data?.role === "administrator" || org.data?.role === "driftsleder";
  const [uke, setUke] = useState(() => mandag(new Date()));
  const [person, setPerson] = useState("");
  const [bareApne, setBareApne] = useState(false);
  const [apen, setApen] = useState<string | null>(null);
  const [ny, setNy] = useState(false);
  const [nyttFravaer, setNyttFravaer] = useState(false);
  const fra = isoDato(uke);
  const til = isoDato(plussDager(uke, 6));
  const timer = useQuery(timerQuery(fra, til, person || undefined));
  const brukere = useQuery({ ...brukereQuery, enabled: leder });
  const arter = useQuery(lonnsarterQuery);
  const qc = useQueryClient();

  const godkjenn = useMutation({
    meta: { melding: "Godkjent" },
    mutationFn: async (ider: string[]) => {
      for (const id of ider) await godkjennTime(id);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["timer"] }),
  });

  // Lønn kjøres gjerne per måned, så CSV-en tar hele måneden uka starter i.
  const csv = useMutation({
    mutationFn: async () => {
      const mFra = isoDato(new Date(uke.getFullYear(), uke.getMonth(), 1));
      const mTil = isoDato(new Date(uke.getFullYear(), uke.getMonth() + 1, 0));
      const [liste, fravaer] = await Promise.all([qc.fetchQuery(timerQuery(mFra, mTil, person || undefined)), qc.fetchQuery(fravaerQuery(mFra, mTil, person || undefined))]);
      if (!liste.length && !fravaer.length) throw new Error("Ingen timer eller fravær den måneden.");
      const [arterListe, arbeidstid] = await Promise.all([qc.fetchQuery(lonnsarterQuery), qc.fetchQuery(arbeidstidQuery)]);
      lastNedTimerCsv(liste, mFra, mTil, fravaer, arterListe, arbeidstid.normal_day_minutes);
    },
  });

  const grupper = useMemo(() => {
    const m = new Map<string, { id: string; navn: string; rader: Time[]; sum: number; apne: string[] }>();
    for (const t of timer.data ?? []) {
      if (bareApne && t.status === "godkjent") continue;
      const g = m.get(t.user_id) ?? { id: t.user_id, navn: t.user_name, rader: [], sum: 0, apne: [] };
      g.rader.push(t);
      g.sum += t.minutes;
      if (t.status !== "godkjent") g.apne.push(t.id);
      m.set(t.user_id, g);
    }
    for (const g of m.values()) g.rader.sort((a, b) => a.start.localeCompare(b.start));
    return [...m.values()].sort((a, b) => a.navn.localeCompare(b.navn, "nb"));
  }, [timer.data, bareApne]);

  const total = (timer.data ?? []).reduce((s, t) => s + t.minutes, 0);
  const ikkeGodkjent = (timer.data ?? []).filter((t) => t.status !== "godkjent");
  const denneUka = fra === isoDato(mandag(new Date()));

  return (
    <div className="max-w-5xl space-y-5">
      <PageHeader title="Timer">
        {!nyttFravaer && <SecondaryButton onClick={() => setNyttFravaer(true)}>Registrer fravær</SecondaryButton>}
        {!ny && (
          <PrimaryButton className="px-6 sm:w-auto" onClick={() => setNy(true)}>
            <span className="inline-flex items-center gap-2">
              <Ikon navn="pluss" />
              Før timer
            </span>
          </PrimaryButton>
        )}
      </PageHeader>
      {nyttFravaer && (
        <section className="overflow-hidden rounded-card border border-line bg-surface">
          <h2 className="border-b border-line px-4 py-3 font-bold">Registrer fravær</h2>
          <div className="px-4 py-4">
            <FravaerSkjema leder={leder} lukk={() => setNyttFravaer(false)} />
          </div>
        </section>
      )}
      {ny && (
        <section className="overflow-hidden rounded-card border border-line bg-surface">
          <h2 className="border-b border-line px-4 py-3 font-bold">Før timer for deg selv</h2>
          <TimeSkjema lukk={() => setNy(false)} />
        </section>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center rounded-control border border-line bg-surface">
          <button className="grid h-12 w-12 place-items-center text-muted hover:text-text" aria-label="Forrige uke" onClick={() => setUke(plussDager(uke, -7))}>
            ‹
          </button>
          <div className="min-w-44 px-2 text-center">
            <div className="font-semibold">Uke {ukenummer(uke)}</div>
            <div className="text-sm text-muted">
              {kort(uke)}–{kort(plussDager(uke, 6))}
            </div>
          </div>
          <button className="grid h-12 w-12 place-items-center text-muted hover:text-text" aria-label="Neste uke" onClick={() => setUke(plussDager(uke, 7))}>
            ›
          </button>
        </div>
        {!denneUka && <TextButton onClick={() => setUke(mandag(new Date()))}>Denne uka</TextButton>}
        <TextButton disabled={csv.isPending} onClick={() => csv.mutate()}>
          <Ikon navn="dokument" />
          CSV for {uke.toLocaleDateString("nb-NO", { month: "long" })}
        </TextButton>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={bareApne} onChange={setBareApne} label="Bare ikke godkjente" />
          Bare ikke godkjente
        </label>
        {leder && (
          <div className="w-full sm:ml-auto sm:w-64">
            <Velger etikett="Person" tomValg="Alle" plassholder="Søk person" valg={brukerValg(brukere.data)} verdi={person} onVelg={setPerson} />
          </div>
        )}
      </div>

      <ErrorText>{timer.error?.message ?? godkjenn.error?.message ?? csv.error?.message}</ErrorText>

      {timer.data && timer.data.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-8 gap-y-2 rounded-card border border-line bg-surface px-5 py-4">
          <div>
            <div className="text-sm text-muted">Totalt</div>
            <div className="tall text-2xl font-extrabold">{varighet(total)}</div>
          </div>
          <div>
            <div className="text-sm text-muted">Ikke godkjent</div>
            <div className="tall text-2xl font-extrabold">{varighet(ikkeGodkjent.reduce((s, t) => s + t.minutes, 0))}</div>
          </div>
          {leder && ikkeGodkjent.length > 0 && (
            <PrimaryButton className="ml-auto px-6 sm:w-auto" disabled={godkjenn.isPending} onClick={() => godkjenn.mutate(ikkeGodkjent.map((t) => t.id))}>
              {godkjenn.isPending ? "Godkjenner …" : `Godkjenn hele uka (${ikkeGodkjent.length})`}
            </PrimaryButton>
          )}
        </div>
      )}

      {grupper.map((g) => (
        <section key={g.id} className="overflow-hidden rounded-card border border-line bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
            <h2 className="font-bold">
              {g.navn} <span className="tall font-normal text-muted">· {varighet(g.sum)}</span>
            </h2>
            {leder && g.apne.length > 0 && (
              <SecondaryButton disabled={godkjenn.isPending} onClick={() => godkjenn.mutate(g.apne)}>
                Godkjenn alle ({g.apne.length})
              </SecondaryButton>
            )}
          </div>
          <ul>
            {g.rader.map((t) => (
              <li key={t.id} className="border-t border-line first:border-t-0">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
                  <button className="flex min-h-12 min-w-0 flex-1 flex-wrap items-center gap-x-4 text-left" onClick={() => setApen(apen === t.id ? null : t.id)}>
                    <span className="w-28 text-muted">{dagTekst(t.start)}</span>
                    <span className="tall w-28">
                      {klokke(t.start)}–{klokke(t.end)}
                    </span>
                    <span className="order-last min-w-0 basis-full sm:order-none sm:basis-0 sm:flex-1">
                      <span className="block truncate">{t.task_title ?? t.site_name ?? "Uten sted"}</span>
                      {(t.customer_name || t.note || (t.task_title && t.site_name)) && (
                        <span className="block truncate text-sm text-muted">{[t.task_title ? t.site_name : null, t.customer_name, t.note].filter(Boolean).join(" · ")}</span>
                      )}
                    </span>
                    {t.wage_type_code && <Badge tone="info">{arter.data?.find((a) => a.code === t.wage_type_code)?.name ?? t.wage_type_code}</Badge>}
                    <span className="tall ml-auto font-semibold sm:ml-0">{varighet(t.minutes)}</span>
                  </button>
                  {t.status === "godkjent" ? (
                    <span title={t.approved_by_name ? `Godkjent av ${t.approved_by_name}` : undefined}>
                      <Badge tone="ok">Godkjent</Badge>
                    </span>
                  ) : leder ? (
                    <SecondaryButton disabled={godkjenn.isPending} onClick={() => godkjenn.mutate([t.id])}>
                      Godkjenn
                    </SecondaryButton>
                  ) : (
                    <Badge>Venter</Badge>
                  )}
                </div>
                {apen === t.id && <TimeSkjema time={t} kanRette={leder || t.status !== "godkjent"} lukk={() => setApen(null)} />}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <FravaerListe fra={fra} til={til} person={person} leder={leder} bareApne={bareApne} />
      {timer.isPending && <Laster />}
      {timer.isSuccess && grupper.length === 0 && <Empty>{bareApne ? "Alt er godkjent denne uka." : "Ingen timer denne uka."}</Empty>}
    </div>
  );
}

// Retter en time, eller fører en ny (uten `time`) for den innloggede.
function TimeSkjema({ time, kanRette = true, lukk }: { time?: Time; kanRette?: boolean; lukk: () => void }) {
  const qc = useQueryClient();
  const steder = useQuery(stederQuery);
  const [dato, setDato] = useState(time ? isoDato(new Date(time.start)) : isoDato(new Date()));
  const [fra, setFra] = useState(time ? klokke(time.start) : "07:00");
  const [til, setTil] = useState(time ? klokke(time.end) : "15:00");
  const [sted, setSted] = useState(time?.site_id ?? "");
  const [notat, setNotat] = useState(time?.note ?? "");
  const [nyId] = useState(() => lagId());
  const arter = useQuery(lonnsarterQuery);
  const [lonnsart, setLonnsart] = useState(time?.wage_type_code ?? "");
  const stedvalg = useMemo(() => (steder.data ?? []).map((s) => ({ id: s.id, navn: s.name, detalj: s.customer_name ?? undefined })), [steder.data]);
  const lagre = useMutation({
    meta: { melding: time ? "Timen er rettet" : "Timen er ført" },
    mutationFn: () => {
      const body = { ...tilIso(dato, fra, til), site_id: sted || null, note: notat.trim() || null, wage_type_code: lonnsart };
      return time ? rettTime(time.id, body) : forTime({ ...body, id: nyId });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["timer"] });
      lukk();
    },
  });
  const angre = useMutation({
    meta: { melding: "Godkjenningen er angret" },
    mutationFn: () => angreGodkjenning(time!.id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["timer"] }),
  });
  const send = (e: FormEvent) => {
    e.preventDefault();
    lagre.mutate();
  };
  const kilde = time && (time.trip_id || time.task_id) && (
    <p className="text-sm text-muted sm:col-span-3">
      {time.trip_id ? "Timen kom fra en brøytetur. " : "Timen kom fra oppgaven "}
      {time.trip_id ? (
        <Link to="/turlogg" search={{ id: time.trip_id }} className="font-semibold text-link underline-offset-2 hover:underline">
          Se turen med spor
        </Link>
      ) : (
        <Link to="/oppgaver" search={{ id: time.task_id! }} className="font-semibold text-link underline-offset-2 hover:underline">
          {time.task_title ?? "oppgaven"}
        </Link>
      )}
    </p>
  );
  if (!kanRette)
    return (
      <div className="space-y-1 px-4 pb-3">
        {kilde}
        <p className="text-sm text-muted">Timen er godkjent og kan bare rettes av driftsleder.</p>
      </div>
    );
  return (
    <form onSubmit={send} className="grid gap-3 border-t border-line bg-raised/40 px-4 py-4 sm:grid-cols-3">
      {kilde}
      <Field label="Dato" type="date" value={dato} onChange={(e) => setDato(e.target.value)} required />
      <Field label="Fra" type="time" value={fra} onChange={(e) => setFra(e.target.value)} required />
      <Field label="Til" type="time" value={til} onChange={(e) => setTil(e.target.value)} required />
      <div className="sm:col-span-3">
        <Velger etikett="Sted" husk="sted" tomValg="Uten sted" plassholder="Søk sted" valg={stedvalg} verdi={sted} onVelg={setSted} />
      </div>
      {!!arter.data?.length && (
        <div className="sm:col-span-3">
          <Velger etikett="Lønnsart" tomValg="Ordinær tid" plassholder="Søk lønnsart" valg={arter.data.map((a) => ({ id: a.code, navn: a.name, detalj: a.code }))} verdi={lonnsart} onVelg={setLonnsart} />
        </div>
      )}
      <div className="sm:col-span-3">
        <TextArea label="Notat" rows={2} value={notat} onChange={(e) => setNotat(e.target.value)} />
      </div>
      <ErrorText>{lagre.error?.message ?? angre.error?.message}</ErrorText>
      <div className="flex flex-wrap gap-3 sm:col-span-3">
        <PrimaryButton type="submit" className="px-6 sm:w-auto" disabled={lagre.isPending}>
          {lagre.isPending ? "Lagrer …" : "Lagre"}
        </PrimaryButton>
        <SecondaryButton type="button" onClick={lukk}>
          <Ikon navn="angre" /> Avbryt
        </SecondaryButton>
        {time?.status === "godkjent" && (
          <TextButton className="sm:ml-auto" disabled={angre.isPending} onClick={() => angre.mutate()}>
            Angre godkjenning
          </TextButton>
        )}
      </div>
    </form>
  );
}
