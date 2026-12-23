// Brøyting, strøing eller begge deler: valget på kunden, og på et sted som skal ha noe annet enn resten.
// Ett trykk lagrer. Når sjåføren velger brøyting eller strøing, viser appen bare stedene som skal ha det.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, type ReactNode } from "react";
import { kunderQuery, lagreKunde, lagreSted, leggIListe } from "../../lib/drift";
import { arbeidNavn, arbeidValg } from "../../lib/tekst";
import type { Arbeid, Kunde, Sted } from "../../lib/typer";
import { ErrorText } from "../../ui";
import { Segmenter } from "../../Velger";

function Kort({ tittel, verdi, onVelg, feil, children }: { tittel: string; verdi: Arbeid; onVelg: (a: Arbeid) => void; feil?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="rounded-card bg-surface p-5">
      <h2 id={id} className="mb-3 text-lg font-semibold">
        {tittel}
      </h2>
      <Segmenter paaFlate etikett={tittel} valg={arbeidValg} verdi={verdi} onVelg={(v) => v !== verdi && onVelg(v)} />
      <p className="mt-3 text-sm text-muted" aria-live="polite">
        {children}
      </p>
      <ErrorText>{feil}</ErrorText>
    </section>
  );
}

const forklaring: Record<Arbeid, string> = {
  begge: "Med på ruta både når det brøytes og når det strøs.",
  broyting: "Bare med på ruta når det brøytes.",
  stroing: "Bare med på ruta når det strøs.",
};

export function KundeArbeid({ kunde, steder }: { kunde: Kunde; steder: Sted[] }) {
  const qc = useQueryClient();
  const lagre = useMutation({
    meta: { melding: (a) => `${kunde.name}: ${arbeidNavn[a as Arbeid].toLowerCase()}` },
    mutationFn: (work: Arbeid) =>
      lagreKunde(kunde.id, {
        name: kunde.name,
        kind: kunde.kind,
        customer_number: kunde.customer_number,
        contact_name: kunde.contact_name,
        email: kunde.email,
        phone: kunde.phone,
        address: kunde.address,
        note: kunde.note,
        archived: kunde.archived,
        work,
      }),
    onSuccess: (k) => {
      leggIListe(qc, "kunder", k);
      // Stedene følger kunden.
      void qc.invalidateQueries({ queryKey: ["steder"] });
    },
  });
  const valgt = lagre.isPending ? lagre.variables : kunde.work;
  const egne = steder.filter((s) => s.work !== "som_kunden" && s.work !== valgt);
  return (
    <Kort tittel="Hva skal gjøres?" verdi={valgt} onVelg={lagre.mutate} feil={lagre.error?.message}>
      {forklaring[valgt]}
      {egne.length === 1 && ` Unntak: ${egne[0].name}, ${arbeidNavn[egne[0].effective_work].toLowerCase()}.`}
      {egne.length > 1 && ` ${egne.length} steder har eget valg.`}
    </Kort>
  );
}

export function StedArbeid({ sted }: { sted: Sted }) {
  const qc = useQueryClient();
  const kunder = useQuery(kunderQuery);
  const kunden = kunder.data?.find((k) => k.id === sted.customer_id);
  const lagre = useMutation({
    meta: { melding: (a) => `${sted.name}: ${arbeidNavn[a as Arbeid].toLowerCase()}` },
    mutationFn: (valg: Arbeid) =>
      lagreSted(sted.id, {
        name: sted.name,
        kind: sted.kind,
        address: sted.address,
        customer_id: sted.customer_id,
        radius_m: sted.radius_m,
        contact_name: sted.contact_name,
        contact_phone: sted.contact_phone,
        note: sted.note,
        plan_minutes: sted.plan_minutes,
        geometry: sted.geometry,
        lat: sted.lat,
        lon: sted.lon,
        archived: sted.archived,
        // Velges det samme som kunden har, følger stedet kunden igjen.
        work: kunden?.work === valg ? "som_kunden" : valg,
      }),
    onSuccess: (s) => leggIListe(qc, "steder", s),
  });
  const valgt = lagre.isPending ? lagre.variables : sted.effective_work;
  return (
    <Kort tittel="Hva skal gjøres her?" verdi={valgt} onVelg={lagre.mutate} feil={lagre.error?.message}>
      {forklaring[valgt]}
      {kunden && kunden.work !== valgt && ` Resten av ${kunden.name}: ${arbeidNavn[kunden.work].toLowerCase()}.`}
    </Kort>
  );
}
