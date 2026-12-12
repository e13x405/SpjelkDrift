// Prisavtale: én eller flere linjer (fastpris, per tur, per time), for alle kundens steder eller ett sted.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type FormEvent } from "react";
import { Ikon } from "../../ikoner";
import { lagreAvtale, leggIListe } from "../../lib/drift";
import { linjeTyper } from "../../lib/tekst";
import type { Avtale, Avtalelinje, Sted } from "../../lib/typer";
import { ErrorText, Field, PrimaryButton, SecondaryButton, TextButton } from "../../ui";
import { Valgknapper, Velger } from "../../Velger";

interface Linje {
  kind: Avtalelinje["kind"];
  kroner: string;
  site_id: string;
  after_visits: string;
  note: string;
}

const tilLinje = (l: Avtalelinje): Linje => ({
  kind: l.kind,
  kroner: (l.amount_ore / 100).toString().replace(".", ","),
  site_id: l.site_id ?? "",
  after_visits: l.after_visits ? String(l.after_visits) : "",
  note: l.note ?? "",
});

const tomLinje = (): Linje => ({ kind: "fastpris", kroner: "", site_id: "", after_visits: "", note: "" });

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
  const queryClient = useQueryClient();
  const [navn, setNavn] = useState(avtale?.name ?? `Vinter ${new Date().getFullYear()}/${(new Date().getFullYear() + 1) % 100}`);
  // Fastpris faktureres i perioden der avtalen starter, så en ny avtale starter i dag.
  const [fra, setFra] = useState(avtale ? (avtale.valid_from ?? "") : new Date().toLocaleDateString("sv-SE"));
  const [til, setTil] = useState(avtale?.valid_to ?? "");
  const [linjer, setLinjer] = useState<Linje[]>(
    avtale ? avtale.lines.map(tilLinje) : forrige?.lines.length ? forrige.lines.map(tilLinje) : [tomLinje()],
  );
  const stedvalg = useMemo(() => steder.map((s) => ({ id: s.id, navn: s.name, detalj: s.address ?? undefined })), [steder]);

  const endre = (i: number, del: Partial<Linje>) => setLinjer((ls) => ls.map((l, j) => (i === j ? { ...l, ...del } : l)));

  const gyldig = navn.trim() && linjer.length > 0 && linjer.every((l) => ore(l.kroner) !== null && l.kroner.trim());

  const lagre = useMutation({
    mutationFn: (archived: boolean) =>
      lagreAvtale(avtale?.id ?? null, {
        customer_id: kundeId,
        name: navn.trim(),
        valid_from: fra || null,
        valid_to: til || null,
        archived,
        lines: linjer.map((l) => ({
          kind: l.kind,
          amount_ore: ore(l.kroner)!,
          site_id: l.site_id || null,
          after_visits: l.kind === "per_tur" && l.after_visits ? Number(l.after_visits) : null,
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
          <fieldset key={i} className="rounded-control border border-line p-3">
            <legend className="px-1 text-sm text-muted">Pris {i + 1}</legend>
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex-[1_1_140px]">
                <Valgknapper etikett="Type" valg={linjeTyper} verdi={l.kind} onVelg={(kind) => endre(i, { kind })} />
              </div>
              <div className="flex-[1_1_140px]">
                <Field
                  label={l.kind === "fastpris" ? "Beløp (kr eks. mva)" : l.kind === "per_tur" ? "Kr per tur eks. mva" : "Kr per time eks. mva"}
                  inputMode="decimal"
                  value={l.kroner}
                  onChange={(e) => endre(i, { kroner: e.target.value })}
                  required
                />
              </div>
              <div className="flex-[1_1_180px]">
                <Velger
                  etikett="Gjelder"
                  tomValg="Alle kundens steder"
                  plassholder="Søk sted"
                  valg={stedvalg}
                  verdi={l.site_id}
                  onVelg={(site_id) => endre(i, { site_id })}
                />
              </div>
              {l.kind === "per_tur" && (
                <div className="flex-[1_1_140px]">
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
              <button
                type="button"
                aria-label={`Fjern pris ${i + 1}`}
                onClick={() => setLinjer((ls) => ls.filter((_, j) => j !== i))}
                disabled={linjer.length === 1}
                className="grid size-12 place-items-center rounded-control text-muted hover:bg-raised disabled:opacity-30"
              >
                <Ikon navn="slett" />
              </button>
            </div>
            {l.kind === "per_tur" && l.after_visits && (
              <p className="mt-2 text-sm text-muted">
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
