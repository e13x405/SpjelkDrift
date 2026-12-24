// Brøyting, strøing eller begge deler: en rolig linje blant opplysningene om kunden eller stedet. Trykk på den åpner en
// liten meny, og valget lagres med en gang. Sjåføren får bare stedene som skal ha det hen kjører.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Ikon } from "../../ikoner";
import { kunderQuery, lagreKunde, lagreSted, leggIListe } from "../../lib/drift";
import { arbeidNavn } from "../../lib/tekst";
import type { Arbeid, Kunde, Sted } from "../../lib/typer";
import { ErrorText } from "../../ui";

const valgene: { verdi: Arbeid; naar: string }[] = [
  { verdi: "begge", naar: "Alltid med på ruta" },
  { verdi: "broyting", naar: "Med på ruta når det brøytes" },
  { verdi: "stroing", naar: "Med på ruta når det strøs" },
];

function Meny({ verdi, onVelg, somKunden, feil }: { verdi: Arbeid; onVelg: (a: Arbeid) => void; /** Det resten av kunden har. */ somKunden?: Arbeid; feil?: string }) {
  const [apen, setApen] = useState(false);
  const boks = useRef<HTMLSpanElement>(null);
  const knapp = useRef<HTMLButtonElement>(null);
  const rader = () => [...(boks.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])];
  useEffect(() => {
    if (!apen) return;
    boks.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const utenfor = (e: PointerEvent) => !boks.current?.contains(e.target as Node) && setApen(false);
    document.addEventListener("pointerdown", utenfor);
    return () => document.removeEventListener("pointerdown", utenfor);
  }, [apen]);
  function lukk() {
    setApen(false);
    knapp.current?.focus();
  }
  function tast(e: KeyboardEvent) {
    if (!apen) return;
    if (e.key === "Escape") {
      e.stopPropagation();
      lukk();
    } else if (e.key === "Tab") setApen(false);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const r = rader();
      const her = r.indexOf(document.activeElement as HTMLElement);
      r[(her + (e.key === "ArrowDown" ? 1 : -1) + r.length) % r.length]?.focus();
    }
  }
  return (
    <span ref={boks} onKeyDown={tast} className="relative inline-block">
      {/* Trykkflaten er 48 px uten at linjen blir høyere enn de andre. */}
      <button
        ref={knapp}
        type="button"
        aria-haspopup="menu"
        aria-expanded={apen}
        aria-label={`Skal ha: ${arbeidNavn[verdi]}. Endre`}
        onClick={() => setApen((v) => !v)}
        className="-mx-2 -my-3 inline-flex min-h-12 items-center gap-1 rounded-control px-2 hover:text-link"
      >
        {arbeidNavn[verdi]}
        <Ikon navn="ned" className="size-4 text-muted" />
      </button>
      {apen && (
        <span role="menu" aria-label="Skal ha" className="absolute top-full -left-2 z-20 mt-2 block w-72 max-w-[calc(100vw-3rem)] overflow-hidden rounded-card border border-line bg-bg">
          {valgene.map((v, i) => (
            <button
              key={v.verdi}
              type="button"
              role="menuitemradio"
              aria-checked={v.verdi === verdi}
              onClick={() => {
                lukk();
                if (v.verdi !== verdi) onVelg(v.verdi);
              }}
              className={"flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left hover:bg-raised " + (i > 0 ? "border-t border-line" : "")}
            >
              <span className="min-w-0 flex-1">
                <span className="block">{arbeidNavn[v.verdi]}</span>
                <span className="block text-sm text-muted">{v.verdi === somKunden ? "Som resten av kunden" : v.naar}</span>
              </span>
              {v.verdi === verdi && <Ikon navn="sjekk" className="size-5 shrink-0 text-link" />}
            </button>
          ))}
        </span>
      )}
      <ErrorText>{feil}</ErrorText>
    </span>
  );
}

export function KundeArbeid({ kunde }: { kunde: Kunde }) {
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
  return <Meny verdi={lagre.isPending ? lagre.variables : kunde.work} onVelg={lagre.mutate} feil={lagre.error?.message} />;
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
  return <Meny verdi={lagre.isPending ? lagre.variables : sted.effective_work} onVelg={lagre.mutate} somKunden={kunden?.work} feil={lagre.error?.message} />;
}
