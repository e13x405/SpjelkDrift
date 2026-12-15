// Fravær på timesiden: ferie, sykdom, egenmelding, avspasering og permisjon for uka som vises.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { bekreft } from "../../lib/bekreft";
import { angreFravaer, endreFravaer, fravaerNavn, fravaerQuery, fravaerTyper, godkjennFravaer, nyttFravaer, slettFravaer, type Fravaer, type FravaerType } from "../../lib/fravaer";
import { brukereQuery, brukerValg } from "../../lib/kjerne";
import { isoDato } from "../../lib/timer";
import { Badge, ErrorText, Field, PrimaryButton, SecondaryButton, TextArea, TextButton } from "../../ui";
import { Valgknapper, Velger } from "../../Velger";
import { nyId as lagId } from "../../lib/uuid";

const dato = (d: string) => new Date(`${d}T12:00`).toLocaleDateString("nb-NO", { weekday: "short", day: "numeric", month: "short" });
const periode = (f: Fravaer) => (f.from === f.to ? dato(f.from) : `${dato(f.from)}–${dato(f.to)}`);
const omfang = (f: Fravaer) => `${f.weekdays} ${f.weekdays === 1 ? "dag" : "dager"}${f.hours_per_day ? `, ${String(f.hours_per_day).replace(".", ",")} t per dag` : ""}`;

export function FravaerListe({ fra, til, person, leder, bareApne }: { fra: string; til: string; person: string; leder: boolean; bareApne: boolean }) {
  const qc = useQueryClient();
  const liste = useQuery(fravaerQuery(fra, til, person || undefined));
  const [apen, setApen] = useState<string | null>(null);
  const godkjenn = useMutation({
    meta: { melding: "Fraværet er godkjent" },
    mutationFn: godkjennFravaer,
    onSettled: () => qc.invalidateQueries({ queryKey: ["fravaer"] }),
  });
  const rader = (liste.data ?? []).filter((f) => !bareApne || f.status !== "godkjent");
  if (liste.error) return <ErrorText>{liste.error.message}</ErrorText>;
  if (!rader.length) return null;
  return (
    <section className="overflow-hidden rounded-card border border-line bg-surface">
      <h2 className="border-b border-line px-4 py-3 font-bold">Fravær</h2>
      <ul>
        {rader.map((f) => (
          <li key={f.id} className="border-t border-line first:border-t-0">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
              <button className="flex min-h-12 min-w-0 flex-1 flex-wrap items-center gap-x-4 text-left" onClick={() => setApen(apen === f.id ? null : f.id)}>
                <span className="w-40 truncate font-semibold">{f.user_name}</span>
                <Badge tone="info">{fravaerNavn(f.kind)}</Badge>
                <span className="min-w-0 flex-1 truncate">
                  {periode(f)} <span className="text-muted">· {omfang(f)}</span>
                  {f.note && <span className="block truncate text-sm text-muted">{f.note}</span>}
                </span>
              </button>
              {f.status === "godkjent" ? (
                <span title={f.approved_by_name ? `Godkjent av ${f.approved_by_name}` : undefined}>
                  <Badge tone="ok">Godkjent</Badge>
                </span>
              ) : leder ? (
                <SecondaryButton disabled={godkjenn.isPending} onClick={() => godkjenn.mutate(f.id)}>
                  Godkjenn
                </SecondaryButton>
              ) : (
                <Badge>Venter</Badge>
              )}
            </div>
            {apen === f.id && (
              <div className="border-t border-line bg-raised/40 px-4 py-4">
                {leder || f.status !== "godkjent" ? (
                  <FravaerSkjema fravaer={f} leder={leder} lukk={() => setApen(null)} />
                ) : (
                  <p className="text-sm text-muted">Fraværet er godkjent og kan bare endres av driftsleder.</p>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      <ErrorText>{godkjenn.error?.message}</ErrorText>
    </section>
  );
}

/** Nytt fravær (uten `fravaer`) eller endring. Driftsleder kan føre for andre. */
export function FravaerSkjema({ fravaer, leder, lukk }: { fravaer?: Fravaer; leder: boolean; lukk: () => void }) {
  const qc = useQueryClient();
  const brukere = useQuery({ ...brukereQuery, enabled: leder && !fravaer });
  const [person, setPerson] = useState("");
  const [type, setType] = useState<FravaerType>(fravaer?.kind ?? "ferie");
  const [fra, setFra] = useState(fravaer?.from ?? isoDato(new Date()));
  const [til, setTil] = useState(fravaer?.to ?? isoDato(new Date()));
  const [delvis, setDelvis] = useState(!!fravaer?.hours_per_day);
  const [timer, setTimer] = useState(fravaer?.hours_per_day ? String(fravaer.hours_per_day).replace(".", ",") : "");
  const [notat, setNotat] = useState(fravaer?.note ?? "");
  const [nyId] = useState(() => lagId());
  const ferdig = () => {
    void qc.invalidateQueries({ queryKey: ["fravaer"] });
    lukk();
  };
  const lagre = useMutation({
    meta: { melding: fravaer ? "Fraværet er endret" : "Fraværet er registrert" },
    mutationFn: () => {
      const t = delvis ? Number(timer.replace(",", ".")) : null;
      if (delvis && !(t && t > 0 && t < 24)) throw new Error("Skriv inn timer per dag, for eksempel 3,5.");
      const body = { kind: type, from: fra, to: til < fra ? fra : til, hours_per_day: t, note: notat.trim() || null };
      return fravaer ? endreFravaer(fravaer.id, body) : nyttFravaer({ ...body, id: nyId, user_id: person || null });
    },
    onSuccess: ferdig,
  });
  const angre = useMutation({ meta: { melding: "Godkjenningen er angret" }, mutationFn: () => angreFravaer(fravaer!.id), onSuccess: () => qc.invalidateQueries({ queryKey: ["fravaer"] }) });
  const slett = useMutation({
    meta: { melding: "Fraværet er slettet" },
    mutationFn: () => slettFravaer(fravaer!.id),
    onSuccess: ferdig,
  });
  const send = (e: FormEvent) => {
    e.preventDefault();
    lagre.mutate();
  };
  return (
    <form onSubmit={send} className="grid gap-4 sm:grid-cols-2">
      {leder && !fravaer && (
        <div className="sm:col-span-2">
          <Velger etikett="Hvem" tomValg="Meg selv" plassholder="Søk person" valg={brukerValg(brukere.data)} verdi={person} onVelg={setPerson} />
        </div>
      )}
      <div className="sm:col-span-2">
        <Valgknapper etikett="Type" valg={fravaerTyper} verdi={type} onVelg={setType} />
      </div>
      <Field label="Fra og med" type="date" value={fra} onChange={(e) => setFra(e.target.value)} required />
      <Field label="Til og med" type="date" value={til} min={fra} onChange={(e) => setTil(e.target.value)} required />
      <div className="sm:col-span-2">
        <Valgknapper
          etikett="Omfang"
          valg={[
            { verdi: "hel", navn: "Hele dager" },
            { verdi: "delvis", navn: "Deler av dagen" },
          ]}
          verdi={delvis ? "delvis" : "hel"}
          onVelg={(v) => setDelvis(v === "delvis")}
        />
      </div>
      {delvis && <Field label="Timer per dag" inputMode="decimal" value={timer} onChange={(e) => setTimer(e.target.value)} placeholder="For eksempel 3,5" required />}
      <div className="sm:col-span-2">
        <TextArea label="Notat (valgfritt)" rows={2} value={notat} onChange={(e) => setNotat(e.target.value)} />
      </div>
      <div className="sm:col-span-2">
        <ErrorText>{lagre.error?.message ?? angre.error?.message ?? slett.error?.message}</ErrorText>
      </div>
      <div className="flex flex-wrap gap-3 sm:col-span-2">
        <PrimaryButton type="submit" className="px-6 sm:w-auto" disabled={lagre.isPending}>
          {lagre.isPending ? "Lagrer …" : "Lagre"}
        </PrimaryButton>
        <SecondaryButton type="button" onClick={lukk}>
          Avbryt
        </SecondaryButton>
        {fravaer?.status === "godkjent" && (
          <TextButton disabled={angre.isPending} onClick={() => angre.mutate()}>
            Angre godkjenning
          </TextButton>
        )}
        {fravaer && (fravaer.status !== "godkjent" || leder) && (
          <TextButton
            className="sm:ml-auto"
            disabled={slett.isPending}
            onClick={async () => (await bekreft({ tekst: "Slette fraværet?", detalj: `${fravaerNavn(fravaer.kind)} ${periode(fravaer)}.`, ja: "Slett" })) && slett.mutate()}
          >
            Slett
          </TextButton>
        )}
      </div>
    </form>
  );
}
