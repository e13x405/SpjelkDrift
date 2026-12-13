// Brannvern for ett bygg på stedsiden: brannansvarlig, bruk, risikoklasse, rømningsveier og brannperm.
// Ligger inne i stedets skjema, så knappene er type="button" og Enter lagrer bare dette panelet.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Ikon } from "../../ikoner";
import { brannprofilQuery, lagreBrannprofil, lastNedBrannperm, ovelserQuery, ovelseNavn, type Brannprofil } from "../../lib/brannvern";
import { brukereQuery, brukerValg, dato } from "../../lib/kjerne";
import { ErrorText, Field, PrimaryButton, SecondaryButton, TextArea, TextButton } from "../../ui";
import { Valgknapper, Velger } from "../../Velger";

export function BrannvernPanel({ stedId, stedNavn }: { stedId: string; stedNavn: string }) {
  const profil = useQuery(brannprofilQuery(stedId));
  const ovelser = useQuery(ovelserQuery(stedId));
  const [endrer, setEndrer] = useState(false);
  const perm = useMutation({ mutationFn: () => lastNedBrannperm(stedId, stedNavn) });
  const p = profil.data;
  const siste = ovelser.data?.[0];

  return (
    <div className="space-y-2 rounded-control border border-line p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="font-semibold">Brannvern</div>
        {!endrer && p && (
          <TextButton onClick={() => setEndrer(true)}>
            <Ikon navn="innstillinger" />
            Endre
          </TextButton>
        )}
      </div>
      <ErrorText>{profil.error?.message ?? perm.error?.message}</ErrorText>
      {p && !endrer && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-muted">Ansvarlig</dt>
          <dd className={p.responsible_name ? "" : "text-warn"}>
            {p.responsible_name ?? "Ikke satt"}
            {p.responsible_phone && `, ${p.responsible_phone}`}
          </dd>
          {p.usage && (
            <>
              <dt className="text-muted">Bruk</dt>
              <dd>{p.usage}</dd>
            </>
          )}
          {p.risk_class != null && (
            <>
              <dt className="text-muted">Risikoklasse</dt>
              <dd>{p.risk_class}</dd>
            </>
          )}
          {p.meeting_point && (
            <>
              <dt className="text-muted">Møteplass</dt>
              <dd>{p.meeting_point}</dd>
            </>
          )}
          <dt className="text-muted">Siste øvelse</dt>
          <dd>{siste ? `${ovelseNavn(siste.kind)}, ${dato(siste.held_on)}` : <span className="text-crit">Ingen registrert</span>}</dd>
        </dl>
      )}
      {p && endrer && <ProfilSkjema stedId={stedId} profil={p} lukk={() => setEndrer(false)} />}
      {!endrer && (
        <div className="flex flex-wrap gap-2">
          <SecondaryButton disabled={perm.isPending} onClick={() => perm.mutate()}>
            <Ikon navn="dokument" />
            {perm.isPending ? "Lager …" : "Brannperm (PDF)"}
          </SecondaryButton>
          <Link to="/brannvern" search={{ sted: stedId }} className="inline-flex min-h-12 items-center gap-2 rounded-control px-3 font-semibold text-link hover:bg-raised">
            <Ikon navn="pluss" />
            Øvelse
          </Link>
        </div>
      )}
    </div>
  );
}

const risikoValg = [1, 2, 3, 4, 5, 6].map((n) => ({ verdi: String(n), navn: String(n) }));

function ProfilSkjema({ stedId, profil, lukk }: { stedId: string; profil: Brannprofil; lukk: () => void }) {
  const qc = useQueryClient();
  const brukere = useQuery(brukereQuery);
  const [bruker, setBruker] = useState(profil.responsible_user_id ?? "");
  const [navn, setNavn] = useState(profil.responsible_user_id ? "" : (profil.responsible_name ?? ""));
  const [telefon, setTelefon] = useState(profil.responsible_phone ?? "");
  const [bruk, setBruk] = useState(profil.usage ?? "");
  const [personer, setPersoner] = useState(profil.persons != null ? String(profil.persons) : "");
  const [risiko, setRisiko] = useState(profil.risk_class != null ? String(profil.risk_class) : "");
  const [romning, setRomning] = useState(profil.escape_routes ?? "");
  const [moteplass, setMoteplass] = useState(profil.meeting_point ?? "");
  const [notat, setNotat] = useState(profil.notes ?? "");
  const tekst = (t: string) => t.trim() || null;

  const lagre = useMutation({
    mutationFn: () =>
      lagreBrannprofil(stedId, {
        responsible_user_id: bruker || null,
        responsible_name: bruker ? null : tekst(navn),
        responsible_phone: tekst(telefon),
        usage: tekst(bruk),
        persons: personer ? Number(personer) : null,
        risk_class: risiko ? Number(risiko) : null,
        escape_routes: tekst(romning),
        meeting_point: tekst(moteplass),
        notes: tekst(notat),
      }),
    onSuccess: (ny) => {
      qc.setQueryData(brannprofilQuery(stedId).queryKey, ny);
      qc.invalidateQueries({ queryKey: ["brannvern", "oversikt"] });
      lukk();
    },
  });

  return (
    <div
      className="space-y-3"
      onKeyDown={(e) => {
        const mal = e.target as HTMLElement;
        if (e.key === "Enter" && mal.tagName === "INPUT" && mal.getAttribute("role") !== "combobox") {
          e.preventDefault();
          lagre.mutate();
        }
      }}
    >
      <Velger etikett="Brannansvarlig" tomValg="Ikke en bruker her" plassholder="Søk person" valg={brukerValg(brukere.data)} verdi={bruker} onVelg={setBruker} />
      {!bruker && <Field label="Navn på brannansvarlig" value={navn} onChange={(e) => setNavn(e.target.value)} />}
      <Field label="Telefon" type="tel" value={telefon} onChange={(e) => setTelefon(e.target.value)} />
      <Field label="Bruk" value={bruk} onChange={(e) => setBruk(e.target.value)} placeholder="For eksempel «Boligblokk, 24 leiligheter»" />
      <Field label="Personer i bygget normalt" inputMode="numeric" value={personer} onChange={(e) => setPersoner(e.target.value.replace(/\D/g, ""))} />
      <Valgknapper etikett="Risikoklasse (TEK17)" valg={risikoValg} verdi={risiko} onVelg={(v) => setRisiko(v === risiko ? "" : v)} />
      <TextArea label="Rømningsveier" rows={2} value={romning} onChange={(e) => setRomning(e.target.value)} />
      <Field label="Møteplass" value={moteplass} onChange={(e) => setMoteplass(e.target.value)} />
      <TextArea label="Notat" rows={2} value={notat} onChange={(e) => setNotat(e.target.value)} />
      <ErrorText>{lagre.error?.message}</ErrorText>
      <div className="flex gap-2">
        <PrimaryButton type="button" className="px-6 sm:w-auto" disabled={lagre.isPending} onClick={() => lagre.mutate()}>
          {lagre.isPending ? "Lagrer …" : "Lagre"}
        </PrimaryButton>
        <TextButton onClick={lukk}>Avbryt</TextButton>
      </div>
    </div>
  );
}
