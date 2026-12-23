// Prisavtale: én eller flere linjer (fastpris, per tur, per time), for alle kundens steder eller ett sted.
// Per tur og per time kan gjelde én aktivitet (f.eks. strøing), så strøing kan prises for seg.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type FormEvent } from "react";
import { Ikon } from "../../ikoner";
import { useApper } from "../../lib/apper";
import { forslagQuery, lagreMal, malerQuery } from "../../lib/avtaler";
import { lagreAvtale, leggIListe } from "../../lib/drift";
import { VilkarHjelp } from "../Vilkarsmaler";
import { aktivitetNavn, linjeTyper } from "../../lib/tekst";
import type { Avtale, Avtalelinje, Sted } from "../../lib/typer";
import { ErrorText, Field, PrimaryButton, SecondaryButton, TextArea, TextButton } from "../../ui";
import { Valgknapper, Velger } from "../../Velger";
import { bekreft } from "../../lib/bekreft";

interface Linje {
  kind: Avtalelinje["kind"];
  kroner: string;
  site_id: string;
  after_visits: string;
  /** Tom = alle aktiviteter. */
  activity: string;
  note: string;
}

const aktivitetValg = Object.entries(aktivitetNavn).map(([id, navn]) => ({ id, navn }));
const harAktivitet = (kind: Linje["kind"]) => kind === "per_tur" || kind === "per_time";

const tilLinje = (l: Avtalelinje): Linje => ({
  kind: l.kind,
  kroner: (l.amount_ore / 100).toString().replace(".", ","),
  site_id: l.site_id ?? "",
  after_visits: l.after_visits ? String(l.after_visits) : "",
  activity: l.activity ?? "",
  note: l.note ?? "",
});

/** «Vinter 2026/27». Sesongen skifter 1. juli, så en avtale laget i januar får ikke navnet til neste vinter. */
function vinter(na = new Date()): string {
  const ar = na.getMonth() >= 6 ? na.getFullYear() : na.getFullYear() - 1;
  return `Vinter ${ar}/${String((ar + 1) % 100).padStart(2, "0")}`;
}

const tomLinje = (): Linje => ({ kind: "fastpris", kroner: "", site_id: "", after_visits: "", activity: "", note: "" });

/** «1 250,50» → 125050 øre. */
function ore(kroner: string): number | null {
  const v = Number(kroner.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : null;
}

export function AvtaleEditor({
  kundeId,
  avtale,
  steder,
  forrige,
  ferdig,
}: {
  kundeId: string;
  avtale: Avtale | null;
  steder: Sted[];
  /** Kundens siste avtale. En ny avtale starter med de samme prisene, så man bare retter det som er endret. */
  forrige?: Avtale;
  ferdig: () => void;
}) {
  const { bygg } = useApper();
  const queryClient = useQueryClient();
  const [navn, setNavn] = useState(avtale?.name ?? vinter());
  // Fastpris faktureres i perioden der avtalen starter, så en ny avtale starter i dag.
  const [fra, setFra] = useState(avtale ? (avtale.valid_from ?? "") : new Date().toLocaleDateString("sv-SE"));
  const [til, setTil] = useState(avtale?.valid_to ?? "");
  const [linjer, setLinjer] = useState<Linje[]>(
    avtale ? avtale.lines.map(tilLinje) : forrige?.lines.length ? forrige.lines.map(tilLinje) : [tomLinje()],
  );
  // Vilkårene følger med fra forrige avtale, som prisene.
  const [vilkar, setVilkar] = useState(avtale ? (avtale.terms ?? "") : (forrige?.terms ?? ""));
  const stedvalg = useMemo(() => steder.map((s) => ({ id: s.id, navn: s.name, detalj: s.address ?? undefined })), [steder]);

  const endre = (i: number, del: Partial<Linje>) => setLinjer((ls) => ls.map((l, j) => (i === j ? { ...l, ...del } : l)));

  const gyldig = navn.trim() && linjer.length > 0 && linjer.every((l) => ore(l.kroner) !== null && l.kroner.trim());

  const lagre = useMutation({
    meta: { melding: (arkiv) => (arkiv ? "Avtalen er arkivert" : "Avtalen er lagret") },
    mutationFn: (archived: boolean) =>
      lagreAvtale(avtale?.id ?? null, {
        customer_id: kundeId,
        name: navn.trim(),
        valid_from: fra || null,
        valid_to: til || null,
        archived,
        terms: vilkar.trim() || null,
        lines: linjer.map((l) => ({
          kind: l.kind,
          amount_ore: ore(l.kroner)!,
          site_id: l.site_id || null,
          after_visits: l.kind === "per_tur" && l.after_visits ? Number(l.after_visits) : null,
          activity: harAktivitet(l.kind) && l.activity ? (l.activity as NonNullable<Avtalelinje["activity"]>) : null,
          note: l.note.trim() || null,
        })),
      }),
    onSuccess: (lagret) => {
      leggIListe(queryClient, "avtaler", lagret);
      ferdig();
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (gyldig) lagre.mutate(false);
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <div className="min-w-48 flex-[2_1_200px]">
          <Field label="Navn på avtalen" value={navn} onChange={(e) => setNavn(e.target.value)} required />
        </div>
        <div className="flex-[1_1_150px]">
          <Field label="Gjelder fra" type="date" value={fra} onChange={(e) => setFra(e.target.value)} />
        </div>
        <div className="flex-[1_1_150px]">
          <Field label="Gjelder til" type="date" value={til} onChange={(e) => setTil(e.target.value)} />
        </div>
      </div>

      <div className="space-y-3">
        {linjer.map((l, i) => (
          <fieldset key={i} className="@container space-y-3 rounded-control border border-line p-3">
            {/* «Per jobb» teller utførte oppgaver, som hører til appen Bygg. */}
            <legend className="px-1 text-sm text-muted">Pris {i + 1}</legend>
            <div className="flex items-end justify-between gap-3">
              <div className="min-w-0">
                <Valgknapper etikett="Type" valg={linjeTyper.filter((t) => t.verdi !== "per_jobb" || bygg || l.kind === "per_jobb")} verdi={l.kind} onVelg={(kind) => endre(i, { kind })} />
              </div>
              {linjer.length > 1 && (
                <button
                  type="button"
                  aria-label={`Fjern pris ${i + 1}`}
                  onClick={() => setLinjer((ls) => ls.filter((_, j) => j !== i))}
                  className="grid size-12 shrink-0 place-items-center rounded-control text-muted hover:bg-raised"
                >
                  <Ikon navn="slett" />
                </button>
              )}
            </div>
            {/* To og to felt på smal plass, alle på én linje når det er rom til hele teksten. */}
            <div className="grid grid-cols-1 gap-3 @sm:grid-cols-2 @4xl:grid-cols-4">
              <div className="min-w-0">
                <Field
                  label={l.kind === "fastpris" ? "Beløp (kr eks. mva)" : l.kind === "per_tur" ? "Kr per tur eks. mva" : l.kind === "per_jobb" ? "Kr per utført jobb eks. mva" : "Kr per time eks. mva"}
                  inputMode="decimal"
                  value={l.kroner}
                  onChange={(e) => endre(i, { kroner: e.target.value })}
                  required
                />
              </div>
              <div className="min-w-0">
                <Velger
                  etikett="Gjelder"
                  tomValg="Alle kundens steder"
                  plassholder="Søk sted"
                  valg={stedvalg}
                  verdi={l.site_id}
                  onVelg={(site_id) => endre(i, { site_id })}
                />
              </div>
              {harAktivitet(l.kind) && (
                <div className="min-w-0">
                  <Velger
                    etikett="Aktivitet"
                    tomValg="Alle aktiviteter"
                    plassholder="Søk aktivitet"
                    valg={aktivitetValg}
                    verdi={l.activity}
                    onVelg={(activity) => endre(i, { activity })}
                  />
                </div>
              )}
              {l.kind === "per_tur" && (
                <div className="min-w-0">
                  <Field
                    label="Betales etter tur nr."
                    type="number"
                    min={0}
                    inputMode="numeric"
                    placeholder="Fra første"
                    value={l.after_visits}
                    onChange={(e) => endre(i, { after_visits: e.target.value })}
                  />
                </div>
              )}
            </div>
            {harAktivitet(l.kind) && l.activity && (
              <p className="text-sm text-muted">
                Gjelder bare turer og timer der sjåføren valgte {aktivitetNavn[l.activity as keyof typeof aktivitetNavn].toLowerCase()} i appen.
              </p>
            )}
            {l.kind === "per_tur" && l.after_visits && (
              <p className="text-sm text-muted">
                De første {l.after_visits} turene i perioden faktureres ikke per tur, bare turene etter det.
              </p>
            )}
          </fieldset>
        ))}
        <TextButton onClick={() => setLinjer((ls) => [...ls, tomLinje()])}>
          <Ikon navn="pluss" />
          Legg til pris
        </TextButton>
      </div>

      <Vilkar verdi={vilkar} onEndre={setVilkar} />

      <ErrorText>{lagre.error?.message}</ErrorText>
      <div className="flex flex-wrap gap-3">
        <PrimaryButton type="submit" disabled={!gyldig || lagre.isPending} className="sm:w-auto">
          Lagre avtale
        </PrimaryButton>
        <SecondaryButton className="h-14" onClick={ferdig}>
          Avbryt
        </SecondaryButton>
        {avtale && (
          <SecondaryButton className="h-14" onClick={() => lagre.mutate(true)} disabled={lagre.isPending}>
            Arkiver avtalen
          </SecondaryButton>
        )}
      </div>
    </form>
  );
}

/** Egne vilkår på avtalen (tidspunkt, snøhøyde, betaling), med maler å starte fra. */
function Vilkar({ verdi, onEndre }: { verdi: string; onEndre: (v: string) => void }) {
  const queryClient = useQueryClient();
  const maler = useQuery(malerQuery);
  const forslag = useQuery(forslagQuery);
  const [malnavn, setMalnavn] = useState<string | null>(null);

  const valg = useMemo(
    () => [
      ...(maler.data ?? []).map((m) => ({ id: `mal:${m.id}`, navn: m.name, detalj: "Mal", tekst: m.body })),
      ...(forslag.data ?? []).map((f) => ({ id: `forslag:${f.name}`, navn: f.name, detalj: "Forslag fra SpjelkDrift", tekst: f.body })),
    ],
    [maler.data, forslag.data],
  );

  const lagreSomMal = useMutation({
    mutationFn: (navn: string) => lagreMal(null, { name: navn.trim(), body: verdi }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: malerQuery.queryKey });
      setMalnavn(null);
    },
  });

  async function bruk(id: string) {
    const v = valg.find((x) => x.id === id);
    if (!v) return;
    if (verdi.trim() && verdi.trim() !== v.tekst.trim() && !(await bekreft({ tekst: `Bytte ut vilkårene med «${v.navn}»?`, detalj: "Teksten du har skrevet, blir erstattet.", ja: "Bytt ut", farlig: false })))
      return;
    onEndre(v.tekst);
  }

  return (
    <div className="space-y-3 rounded-control border border-line p-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-[1_1_240px]">
          <Velger etikett="Bruk mal" plassholder="Velg mal eller forslag" valg={valg} verdi="" onVelg={bruk} husk="vilkarsmal" />
        </div>
        {verdi.trim() && malnavn === null && (
          <TextButton onClick={() => setMalnavn("")}>
            <Ikon navn="lagre" />
            Lagre som mal
          </TextButton>
        )}
      </div>
      {malnavn !== null && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-[1_1_220px]">
            <Field
              label="Navn på malen"
              value={malnavn}
              onChange={(e) => setMalnavn(e.target.value)}
              onKeyDown={(e) => {
                // Enter lagrer malen, ikke hele avtalen.
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (malnavn.trim()) lagreSomMal.mutate(malnavn);
                }
              }}
              autoFocus
            />
          </div>
          <SecondaryButton onClick={() => lagreSomMal.mutate(malnavn)} disabled={!malnavn.trim() || lagreSomMal.isPending}>
            Lagre mal
          </SecondaryButton>
          <TextButton onClick={() => setMalnavn(null)}>Avbryt</TextButton>
        </div>
      )}
      <ErrorText>{lagreSomMal.error?.message}</ErrorText>
      {lagreSomMal.isSuccess && malnavn === null && <p className="text-sm text-ok">Malen er lagret.</p>}
      <TextArea
        label="Vilkår (valgfritt)"
        value={verdi}
        onChange={(e) => onEndre(e.target.value)}
        rows={verdi ? 10 : 3}
        maxLength={20000}
        placeholder="For eksempel når det brøytes, fra hvilken snøhøyde, og betalingsvilkår."
      />
      <VilkarHjelp />
    </div>
  );
}
