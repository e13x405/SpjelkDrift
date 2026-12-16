// Innstillinger > Bedriften: normal arbeidsdag (grensen for overtid) og lønnsarter som timene kan merkes med.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Ikon } from "../../ikoner";
import { arbeidstidQuery, lagreArbeidstid, lagreLonnsarter, lonnsarterQuery, lonnsartTyper, type Lonnsart } from "../../lib/lonn";
import { Card, ErrorText, Field, PrimaryButton, SecondaryButton, TextButton } from "../../ui";
import { Velger } from "../../Velger";

const timerTekst = (min: number) => String(Math.round((min / 60) * 100) / 100).replace(".", ",");

export function Lonnsarter({ admin }: { admin: boolean }) {
  const qc = useQueryClient();
  const arter = useQuery(lonnsarterQuery);
  const tid = useQuery(arbeidstidQuery);
  const [dag, setDag] = useState<string | null>(null);
  const [rader, setRader] = useState<Lonnsart[] | null>(null);
  const liste = rader ?? arter.data ?? [];

  const lagreDag = useMutation({
    meta: { melding: "Arbeidsdagen er lagret" },
    mutationFn: (min: number) => lagreArbeidstid(min),
    onSuccess: (r) => {
      qc.setQueryData(arbeidstidQuery.queryKey, r);
      setDag(null);
    },
  });
  const lagre = useMutation({
    meta: { melding: "Lønnsartene er lagret" },
    mutationFn: () => {
      const rene = liste.map((l) => ({ ...l, code: l.code.trim(), name: l.name.trim() })).filter((l) => l.code || l.name);
      if (rene.some((l) => !l.code || !l.name)) throw new Error("Hver lønnsart trenger både nummer og navn.");
      if (new Set(rene.map((l) => l.code.toLowerCase())).size !== rene.length) throw new Error("To lønnsarter har samme nummer.");
      return lagreLonnsarter(rene);
    },
    onSuccess: (r) => {
      qc.setQueryData(lonnsarterQuery.queryKey, r);
      setRader(null);
    },
  });

  const dagTekst = dag ?? (tid.data ? timerTekst(tid.data.normal_day_minutes) : "");
  const dagTall = Number(dagTekst.replace(",", "."));
  const dagUgyldig = !Number.isFinite(dagTall) || dagTall < 1 || dagTall > 24;
  const endre = (i: number, felt: Partial<Lonnsart>) => setRader(liste.map((l, j) => (j === i ? { ...l, ...felt } : l)));

  function onDag(e: FormEvent) {
    e.preventDefault();
    if (!dagUgyldig) lagreDag.mutate(Math.round(dagTall * 60));
  }
  function onArter(e: FormEvent) {
    e.preventDefault();
    lagre.mutate();
  }

  return (
    <Card>
      <h2 className="mb-1 text-lg font-semibold">Lønnsarter og overtid</h2>
      <p className="mb-3 text-sm text-muted">
        Timer utover en normal arbeidsdag vises som overtid i CSV-en til lønn. Lønnsartene kan velges på hver time, og nummeret kommer med i CSV-en, så det kan legges rett inn i lønnssystemet.
      </p>
      <form onSubmit={onDag} className="mb-5 flex flex-wrap items-end gap-3">
        <div className="w-48">
          <Field label="Normal arbeidsdag (timer)" inputMode="decimal" value={dagTekst} onChange={(e) => setDag(e.target.value)} disabled={!admin} />
        </div>
        {admin && (
          <PrimaryButton type="submit" className="sm:w-auto" disabled={dagUgyldig || dag === null || lagreDag.isPending}>
            Lagre
          </PrimaryButton>
        )}
      </form>
      <ErrorText>{dag !== null && dagUgyldig ? "Skriv et tall mellom 1 og 24, for eksempel 7,5." : (tid.error?.message ?? lagreDag.error?.message)}</ErrorText>

      <form onSubmit={onArter} className="space-y-3">
        {liste.length === 0 && arter.isSuccess && <p className="text-sm text-muted">Ingen lønnsarter ennå. Uten lønnsarter er alle timer ordinær tid.</p>}
        {liste.map((l, i) => (
          <div key={i} className="grid items-end gap-2 sm:grid-cols-[7rem_1fr_12rem_auto]">
            <Field label="Nummer" value={l.code} onChange={(e) => endre(i, { code: e.target.value })} disabled={!admin} placeholder="OT50" />
            <Field label="Navn" value={l.name} onChange={(e) => endre(i, { name: e.target.value })} disabled={!admin} placeholder="Overtid 50 %" />
            <Velger etikett="Type" valg={lonnsartTyper} verdi={l.kind} onVelg={(v) => v && endre(i, { kind: v as Lonnsart["kind"] })} />
            {admin && (
              <TextButton aria-label={`Fjern ${l.name || "lønnsart"}`} onClick={() => setRader(liste.filter((_, j) => j !== i))}>
                <Ikon navn="fjern" />
              </TextButton>
            )}
          </div>
        ))}
        {admin && (
          <div className="flex flex-wrap gap-3">
            <SecondaryButton onClick={() => setRader([...liste, { code: "", name: "", kind: "overtid50" }])}>
              <span className="inline-flex items-center gap-2">
                <Ikon navn="pluss" />
                Ny lønnsart
              </span>
            </SecondaryButton>
            {rader && (
              <PrimaryButton type="submit" className="sm:w-auto" disabled={lagre.isPending}>
                Lagre lønnsartene
              </PrimaryButton>
            )}
          </div>
        )}
        <ErrorText>{arter.error?.message ?? lagre.error?.message}</ErrorText>
        {!admin && <p className="text-sm text-muted">Bare administrator kan endre lønnsarter og arbeidsdag.</p>}
      </form>
    </Card>
  );
}
