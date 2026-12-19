// Vedlikeholdsplan: tiltak gruppert per år med sum, filtrert på sted. Tiltak kan gjøres om til oppgaver.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useMemo, useState, type FormEvent } from "react";
import { Ikon } from "../../ikoner";
import { stederQuery } from "../../lib/drift";
import { brukereQuery, brukerValg, objekterQuery } from "../../lib/kjerne";
import { useSnarvei } from "../../lib/snarvei";
import { visKroner } from "../../lib/tekst";
import {
  kronerTilOre,
  lagreTiltak,
  lastNedPlan,
  oreTilKroner,
  prioritetValg,
  slettTiltak,
  statusValg,
  tiltakQuery,
  tiltakTilOppgave,
  type Tiltak,
  type TiltakStatus,
} from "../../lib/vedlikehold";
import { Badge, Empty, ErrorText, Field, PageHeader, PrimaryButton, SecondaryButton, Switch, TextArea, TextButton } from "../../ui";
import { Valgknapper, Velger } from "../../Velger";
import { bekreft } from "../../lib/bekreft";
import { SideFilter } from "../Toppmeny";
import { BehovKo } from "./Behov";

const iAr = new Date().getFullYear();
const PERIODE = 10;

export function Vedlikehold() {
  const { sted: stedFraAdresse } = useSearch({ strict: false }) as { sted?: string };
  const navigate = useNavigate();
  const [sted, settSted] = useState(stedFraAdresse ?? "");
  const [fraAr, setFraAr] = useState(iAr);
  const [visUtforte, setVisUtforte] = useState(false);
  const [redigerer, setRedigerer] = useState<Tiltak | "ny" | null>(null);
  useSnarvei("n", () => setRedigerer("ny"));
  useSnarvei("escape", () => setRedigerer(null));
  const tilAr = fraAr + PERIODE - 1;
  const tiltak = useQuery(tiltakQuery(fraAr, tilAr, sted || undefined));
  const steder = useQuery(stederQuery);
  const stedvalg = useMemo(() => (steder.data ?? []).filter((s) => !s.archived).map((s) => ({ id: s.id, navn: s.name, detalj: s.address ?? undefined })), [steder.data]);
  const stedNavn = steder.data?.find((s) => s.id === sted)?.name ?? "";
  const pdf = useMutation({ mutationFn: () => lastNedPlan(sted, stedNavn, PERIODE) });

  const setSted = (id: string) => {
    settSted(id);
    navigate({ to: ".", search: id ? { sted: id } : {}, replace: true });
  };

  const ar = useMemo(() => {
    const m = new Map<number, { ar: number; rader: Tiltak[]; sum: number }>();
    for (const t of tiltak.data ?? []) {
      if (!visUtforte && t.status === "utfort") continue;
      const g = m.get(t.planned_year) ?? { ar: t.planned_year, rader: [], sum: 0 };
      g.rader.push(t);
      if (t.status !== "utsatt") g.sum += (t.status === "utfort" ? (t.actual_cost_ore ?? t.estimated_cost_ore) : t.estimated_cost_ore) ?? 0;
      m.set(t.planned_year, g);
    }
    for (const g of m.values()) g.rader.sort((a, b) => a.priority - b.priority || a.title.localeCompare(b.title, "nb"));
    return [...m.values()].sort((a, b) => a.ar - b.ar);
  }, [tiltak.data, visUtforte]);
  const totalt = ar.reduce((s, g) => s + g.sum, 0);

  return (
    <div className="space-y-5">
      <PageHeader title="Vedlikeholdsplan">
        <SideFilter />
        {sted && (
          <SecondaryButton disabled={pdf.isPending} onClick={() => pdf.mutate()}>
            <Ikon navn="dokument" />
            {pdf.isPending ? "Lager PDF …" : "PDF til styret"}
          </SecondaryButton>
        )}
        <PrimaryButton className="sm:w-auto" onClick={() => setRedigerer("ny")}>
          <span className="inline-flex items-center gap-2">
            <Ikon navn="pluss" />
            Nytt tiltak
          </span>
        </PrimaryButton>
      </PageHeader>
      <p className="max-w-2xl text-muted">Det som skal gjøres de neste årene, med kostnad og prioritet. Velg et sted for å lage en PDF til eier eller styret.</p>
      <BehovKo />

      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full sm:w-72">
          <Velger etikett="Sted" tomValg="Alle steder" plassholder="Søk sted" valg={stedvalg} verdi={sted} onVelg={setSted} />
        </div>
        <div className="flex items-center rounded-control border border-line bg-bg">
          <button className="grid h-12 w-12 place-items-center text-muted hover:text-text" aria-label="Tidligere år" onClick={() => setFraAr(fraAr - 1)}>
            ‹
          </button>
          <span className="tall min-w-28 text-center font-semibold">
            {fraAr}–{tilAr}
          </span>
          <button className="grid h-12 w-12 place-items-center text-muted hover:text-text" aria-label="Senere år" onClick={() => setFraAr(fraAr + 1)}>
            ›
          </button>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={visUtforte} onChange={setVisUtforte} label="Vis utførte" />
          Vis utførte
        </label>
      </div>

      <ErrorText>{tiltak.error?.message ?? pdf.error?.message}</ErrorText>

      <div className="flex flex-wrap items-start gap-5">
        <div className="min-w-0 flex-[2_1_480px] space-y-4">
          {ar.length > 0 && (
            <div className="flex items-baseline justify-between rounded-card bg-surface px-5 py-4">
              <span className="text-muted">
                Sum {fraAr}–{tilAr} eks. mva
              </span>
              <span className="tall text-2xl font-semibold">{visKroner(totalt)}</span>
            </div>
          )}
          {ar.map((g) => (
            <section key={g.ar} className="overflow-hidden rounded-card bg-surface">
              <div className="flex items-baseline justify-between border-b border-line px-4 py-3">
                <h2 className="tall text-lg font-semibold">{g.ar}</h2>
                <span className="tall font-semibold">{visKroner(g.sum)}</span>
              </div>
              <ul className="divide-y divide-line">
                {g.rader.map((t) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => setRedigerer(t)}
                      className={"flex min-h-12 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-raised " + (redigerer !== "ny" && redigerer?.id === t.id ? "bg-raised" : "")}
                    >
                      <div className="min-w-0 flex-1">
                        <div className={"truncate font-semibold " + (t.status === "utfort" ? "text-muted line-through" : "")}>{t.title}</div>
                        <div className="truncate text-sm text-muted">{[sted ? null : t.site_name, t.object_name].filter(Boolean).join(" · ") || " "}</div>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span className="tall font-semibold">{t.estimated_cost_ore != null ? visKroner(t.status === "utfort" ? (t.actual_cost_ore ?? t.estimated_cost_ore) : t.estimated_cost_ore) : "–"}</span>
                        <span className="flex gap-1">
                          {t.status === "planlagt" ? (
                            <Badge tone={prioritetValg[t.priority - 1]?.tone ?? "neutral"}>{prioritetValg[t.priority - 1]?.navn}</Badge>
                          ) : (
                            <Badge tone={t.status === "utfort" ? "ok" : "neutral"}>{statusValg.find((s) => s.verdi === t.status)?.navn}</Badge>
                          )}
                          {t.task_id && <Badge tone="info">Oppgave</Badge>}
                        </span>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {tiltak.isSuccess && ar.length === 0 && <Empty>Ingen tiltak i perioden. Trykk «Nytt tiltak» for å legge inn det første.</Empty>}
        </div>
        {redigerer && (
          <div className="min-w-0 flex-[1_1_340px] rounded-card bg-surface p-5 lg:max-w-md">
            <TiltakSkjema key={redigerer === "ny" ? "ny" : redigerer.id} tiltak={redigerer === "ny" ? null : redigerer} stedForslag={sted} ferdig={() => setRedigerer(null)} />
          </div>
        )}
      </div>
    </div>
  );
}

function TiltakSkjema({ tiltak, stedForslag, ferdig }: { tiltak: Tiltak | null; stedForslag: string; ferdig: () => void }) {
  const qc = useQueryClient();
  const steder = useQuery(stederQuery);
  const objekter = useQuery(objekterQuery);
  const [sted, setSted] = useState(tiltak?.site_id ?? stedForslag);
  const [objekt, setObjekt] = useState(tiltak?.object_id ?? "");
  const [tittel, setTittel] = useState(tiltak?.title ?? "");
  const [beskrivelse, setBeskrivelse] = useState(tiltak?.description ?? "");
  const [ar, setAr] = useState(String(tiltak?.planned_year ?? iAr + 1));
  const [prioritet, setPrioritet] = useState(String(tiltak?.priority ?? 2));
  const [kostnad, setKostnad] = useState(oreTilKroner(tiltak?.estimated_cost_ore));
  const [status, setStatus] = useState<TiltakStatus>(tiltak?.status ?? "planlagt");
  const [utfort, setUtfort] = useState(tiltak?.done_on ?? "");
  const [faktisk, setFaktisk] = useState(oreTilKroner(tiltak?.actual_cost_ore));

  const stedvalg = useMemo(() => (steder.data ?? []).filter((s) => !s.archived).map((s) => ({ id: s.id, navn: s.name, detalj: s.address ?? undefined })), [steder.data]);
  const objektvalg = useMemo(
    () => (objekter.data ?? []).filter((o) => o.site_id === sted).map((o) => ({ id: o.id, navn: o.name, detalj: [o.category, o.location].filter(Boolean).join(" · ") || undefined })),
    [objekter.data, sted],
  );
  const arValg = Array.from({ length: 5 }, (_, i) => ({ verdi: String(iAr + i), navn: String(iAr + i) }));

  const estimert = kronerTilOre(kostnad);
  const faktiskOre = kronerTilOre(faktisk);
  const ugyldig = Number.isNaN(estimert) || Number.isNaN(faktiskOre) || !/^\d{4}$/.test(ar);

  const lagre = useMutation({
    meta: { melding: "Tiltaket er lagret" },
    mutationFn: () =>
      lagreTiltak(tiltak?.id ?? null, {
        site_id: sted,
        object_id: objekt || null,
        title: tittel.trim(),
        description: beskrivelse.trim() || null,
        planned_year: Number(ar),
        priority: Number(prioritet),
        estimated_cost_ore: estimert,
        status,
        done_on: status === "utfort" ? utfort || new Date().toLocaleDateString("sv-SE") : null,
        actual_cost_ore: status === "utfort" ? faktiskOre : null,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["vedlikehold"] });
      ferdig();
    },
  });
  const slett = useMutation({
    mutationFn: () => slettTiltak(tiltak!.id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["vedlikehold"] });
      ferdig();
    },
  });

  const send = (e: FormEvent) => {
    e.preventDefault();
    if (sted && tittel.trim() && !ugyldig) lagre.mutate();
  };

  return (
    <form onSubmit={send} className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-lg font-semibold">{tiltak ? "Tiltak" : "Nytt tiltak"}</h2>
        <button type="button" aria-label="Lukk" onClick={ferdig} className="grid size-12 shrink-0 place-items-center rounded-control text-muted hover:bg-raised">
          <Ikon navn="fjern" />
        </button>
      </div>
      <Field label="Hva skal gjøres" value={tittel} onChange={(e) => setTittel(e.target.value)} autoFocus={!tiltak} placeholder="For eksempel «Skifte takrenner»" />
      <Velger
        etikett="Sted"
        husk="sted"
        plassholder="Søk sted"
        valg={stedvalg}
        verdi={sted}
        onVelg={(id) => {
          setSted(id);
          setObjekt("");
        }}
      />
      {objektvalg.length > 0 && <Velger etikett="Objekt (valgfritt)" tomValg="Hele stedet" plassholder="Søk objekt" valg={objektvalg} verdi={objekt} onVelg={setObjekt} />}
      <div className="space-y-2">
        <Valgknapper etikett="År" valg={arValg} verdi={arValg.some((a) => a.verdi === ar) ? ar : ("" as string)} onVelg={setAr} />
        <Field label="Eller skriv år" inputMode="numeric" value={ar} onChange={(e) => setAr(e.target.value.replace(/\D/g, "").slice(0, 4))} />
      </div>
      <Valgknapper etikett="Prioritet" valg={prioritetValg} verdi={prioritet} onVelg={setPrioritet} />
      <Field label="Anslått kostnad, kr eks. mva (valgfritt)" inputMode="decimal" value={kostnad} onChange={(e) => setKostnad(e.target.value)} />
      <TextArea label="Beskrivelse (valgfritt)" rows={3} value={beskrivelse} onChange={(e) => setBeskrivelse(e.target.value)} />
      {tiltak && <Valgknapper etikett="Status" valg={statusValg} verdi={status} onVelg={setStatus} />}
      {status === "utfort" && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Utført dato" type="date" value={utfort} onChange={(e) => setUtfort(e.target.value)} />
          <Field label="Faktisk kostnad, kr" inputMode="decimal" value={faktisk} onChange={(e) => setFaktisk(e.target.value)} />
        </div>
      )}
      <ErrorText>{lagre.error?.message ?? slett.error?.message ?? (ugyldig && (kostnad || faktisk) ? "Skriv kostnaden som et tall, for eksempel 12 500." : null)}</ErrorText>
      <PrimaryButton type="submit" disabled={!sted || !tittel.trim() || ugyldig || lagre.isPending}>
        {lagre.isPending ? "Lagrer …" : "Lagre"}
      </PrimaryButton>
      {tiltak && <TilOppgave tiltak={tiltak} />}
      {tiltak && (
        <TextButton className="!text-crit" disabled={slett.isPending} onClick={async () => (await bekreft({ tekst: `Slette «${tiltak.title}» fra planen?`, ja: "Slett" })) && slett.mutate()}>
          <Ikon navn="slett" />
          Slett tiltaket
        </TextButton>
      )}
    </form>
  );
}

/** Når tiltaket skal gjøres: lag en oppgave av det, med samme sted og objekt. */
function TilOppgave({ tiltak }: { tiltak: Tiltak }) {
  const qc = useQueryClient();
  const brukere = useQuery(brukereQuery);
  const [apen, setApen] = useState(false);
  const [person, setPerson] = useState("");
  const [frist, setFrist] = useState("");
  const lag = useMutation({
    mutationFn: () => tiltakTilOppgave(tiltak.id, { assigned_to: person || null, due_date: frist || null }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["vedlikehold"] }),
  });
  const oppgaveId = lag.data?.id ?? tiltak.task_id;
  if (oppgaveId)
    return (
      <Link to="/oppgaver" search={{ id: oppgaveId }} className="inline-flex min-h-12 items-center gap-2 rounded-control px-3 font-semibold text-link hover:bg-raised">
        <Ikon navn="oppgave" />
        Gå til oppgaven
      </Link>
    );
  if (!apen)
    return (
      <SecondaryButton onClick={() => setApen(true)}>
        <Ikon navn="oppgave" />
        Lag oppgave av tiltaket
      </SecondaryButton>
    );
  return (
    <div className="space-y-3 rounded-control border border-line p-3">
      <Velger etikett="Hvem skal gjøre det" husk="person" tomValg="Ikke fordelt" plassholder="Søk person" valg={brukerValg(brukere.data)} verdi={person} onVelg={setPerson} />
      <Field label="Frist (valgfritt)" type="date" value={frist} onChange={(e) => setFrist(e.target.value)} />
      <ErrorText>{lag.error?.message}</ErrorText>
      <div className="flex gap-2">
        <SecondaryButton disabled={lag.isPending} onClick={() => lag.mutate()}>
          {lag.isPending ? "Lager …" : "Lag oppgave"}
        </SecondaryButton>
        <TextButton onClick={() => setApen(false)}>Avbryt</TextButton>
      </div>
    </div>
  );
}
