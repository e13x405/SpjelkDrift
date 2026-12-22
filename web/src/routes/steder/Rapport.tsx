// Rapport for et sted som PDF: brøyting, oppgaver, sjekklister og avvik i perioden. Fin å sende til eier eller tilsyn.
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Ikon } from "../../ikoner";
import { useApper } from "../../lib/apper";
import { avvikRapport, idag, stedRapport } from "../../lib/kjerne";
import { ErrorText, Field, SecondaryButton } from "../../ui";

const ettAarSiden = () => {
  const d = new Date();
  d.setFullYear(d.getFullYear() - 1);
  return d.toLocaleDateString("sv-SE");
};

export function Rapport({ stedId, stedNavn }: { stedId: string; stedNavn: string }) {
  // Oppgaver, sjekklister og avvik hører til appen Bygg. Serveren tar dem heller ikke med uten den.
  const { bygg } = useApper();
  const [fra, setFra] = useState(ettAarSiden);
  const [til, setTil] = useState(idag);
  const gyldig = !!fra && !!til && fra <= til;
  const lag = useMutation({ mutationFn: () => stedRapport(stedId, stedNavn, fra, til) });
  const avvik = useMutation({ mutationFn: () => avvikRapport({ fra, til, site_id: stedId, navn: stedNavn }) });
  return (
    <div
      className="space-y-2 rounded-control border border-line p-3"
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT" && e.preventDefault()}
    >
      <div className="font-semibold">Rapport</div>
      <p className="text-sm text-muted">{bygg
          ? "Brøyting, utført arbeid, sjekklister og avvik for stedet som PDF, klar til å sende til eier eller tilsyn."
          : "Når det er brøytet på stedet, og hvem som kjørte, som PDF til å sende til kunden."}</p>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Fra" type="date" value={fra} onChange={(e) => setFra(e.target.value)} />
        <Field label="Til" type="date" value={til} onChange={(e) => setTil(e.target.value)} />
      </div>
      <ErrorText>{lag.error?.message ?? avvik.error?.message ?? (gyldig ? null : "Fra-datoen må være før til-datoen.")}</ErrorText>
      <div className="flex flex-wrap gap-2">
        <SecondaryButton onClick={() => lag.mutate()} disabled={!gyldig || lag.isPending}>
          <Ikon navn="dokument" />
          {lag.isPending ? "Lager rapport …" : "Last ned rapport (PDF)"}
        </SecondaryButton>
        {bygg && (
          <SecondaryButton onClick={() => avvik.mutate()} disabled={!gyldig || avvik.isPending}>
            <Ikon navn="avvik" />
            {avvik.isPending ? "Lager rapport …" : "Bare avvik (PDF)"}
          </SecondaryButton>
        )}
      </div>
    </div>
  );
}
