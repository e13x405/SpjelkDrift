// Én rute med den som kjører den. Lederen kan bytte sjåfør rett i raden, for godt eller bare for en dag.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Ikon } from "../../ikoner";
import { settFastSjafor, settNatt, slettNatt } from "../../lib/drift";
import { brukereQuery, brukerValg } from "../../lib/kjerne";
import { visMinutter } from "../../lib/tekst";
import { isoDato, plussDager } from "../../lib/timer";
import type { Rute } from "../../lib/typer";
import { hentRute } from "../kunder/leggPaRute";
import { TilgangVarsel, useTilgang } from "../ruter/Tilgang";
import { ErrorText, SecondaryButton, TextButton } from "../../ui";
import { Segmenter, Velger } from "../../Velger";

type Naar = "fast" | "idag" | "imorgen";

/** De som kan kjøre en rute. */
export function useSjaforer() {
  const brukere = useQuery(brukereQuery);
  return brukerValg((brukere.data ?? []).filter((b) => b.role === "feltarbeider" || b.role === "driftsleder" || b.role === "administrator"));
}

/** Lagrer sjåføren for én dag (YYYY-MM-DD), eller fast når `dato` er null. */
export function useSettSjafor() {
  const qc = useQueryClient();
  return useMutation({
    meta: { melding: "Sjåføren er lagret" },
    mutationFn: async ({ rute, sjafor, dato }: { rute: Rute; sjafor: string | null; dato: string | null }) => {
      if (!dato) return void (await settFastSjafor(await hentRute(qc, rute.id), sjafor));
      // Et bytte erstatter hele tildelingen den dagen, så maskinen må være med.
      const na = rute.nights.find((n) => n.date === dato)?.assignment ?? rute.assignment;
      const maskin = na.equipment_id ?? null;
      // Tilbake til den faste: da trengs det ikke noe bytte.
      if (sjafor === (rute.assignment.user_id ?? null) && maskin === (rute.assignment.equipment_id ?? null)) await slettNatt(rute.id, dato);
      else await settNatt(rute.id, dato, { user_id: sjafor, equipment_id: maskin });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ruter"] }),
  });
}

export function RuteRad({ rute, leder }: { rute: Rute; leder: boolean }) {
  const [apen, setApen] = useState(false);
  const id = useId();
  const idag = rute.assignment_for_date ?? rute.assignment;
  const imorgen = rute.nights.find((n) => n.date === isoDato(plussDager(new Date(), 1)));
  const bytter = [
    idag.user_id !== rute.assignment.user_id && `byttet i dag${rute.assignment.user_name ? `, fast er ${rute.assignment.user_name}` : ""}`,
    imorgen && imorgen.assignment.user_id !== rute.assignment.user_id && `${imorgen.assignment.user_name ?? "ingen"} i morgen`,
  ].filter(Boolean);
  const e = rute.estimate;
  const innhold = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{rute.name}</span>
        <span className={"block text-sm " + (idag.user_name ? "text-muted" : "text-crit")}>
          {[idag.user_name ?? "Ingen sjåfør", ...bytter, idag.equipment_name].filter(Boolean).join(" · ")}
        </span>
      </span>
      <span className="tall shrink-0 text-right text-sm text-muted">
        <span className="block">
          {rute.site_ids.length} {rute.site_ids.length === 1 ? "sted" : "steder"}
        </span>
        {e.sites_with_time > 0 && e.sites_with_time === e.sites_total && <span className="block">ca. {visMinutter(e.minutes)}</span>}
      </span>
    </>
  );
  const rad = "flex min-h-16 w-full items-center gap-3 px-4 py-2.5 text-left";
  if (!leder) return <li className={rad}>{innhold}</li>;
  return (
    <li>
      <button type="button" aria-expanded={apen} aria-controls={id} onClick={() => setApen((v) => !v)} className={rad + " hover:bg-raised"}>
        {innhold}
        <Ikon navn={apen ? "opp" : "ned"} className="shrink-0 text-muted" />
      </button>
      {apen && (
        <div id={id}>
          <ByttSjafor rute={rute} lukk={() => setApen(false)} />
        </div>
      )}
    </li>
  );
}

export function ByttSjafor({ rute, lukk }: { rute: Rute; lukk: () => void }) {
  const sjaforer = useSjaforer();
  const tilgang = useTilgang();
  const [naar, setNaar] = useState<Naar>("idag");
  const [sjafor, setSjafor] = useState((rute.assignment_for_date ?? rute.assignment).user_id ?? "");
  const sett = useSettSjafor();
  const dato = naar === "fast" ? null : isoDato(plussDager(new Date(), naar === "idag" ? 0 : 1));
  return (
    <div className="space-y-3 px-4 pt-1 pb-4">
      <Velger etikett="Sjåfør" plassholder="Søk person" tomValg="Ingen sjåfør" valg={tilgang.merk(sjaforer, rute.site_ids)} verdi={sjafor} onVelg={setSjafor} />
      <TilgangVarsel steder={rute.site_ids} id={sjafor} navn={sjaforer.find((s) => s.id === sjafor)?.navn} />
      <Segmenter
        etikett="Når gjelder det"
        valg={[
          { verdi: "idag", navn: "I dag" },
          { verdi: "imorgen", navn: "I morgen" },
          { verdi: "fast", navn: "Fast" },
        ]}
        verdi={naar}
        onVelg={setNaar}
      />
      <ErrorText>{sett.error?.message}</ErrorText>
      <div className="flex flex-wrap items-center gap-2">
        <SecondaryButton disabled={sett.isPending} onClick={() => sett.mutate({ rute, sjafor: sjafor || null, dato }, { onSuccess: lukk })}>
          Lagre
        </SecondaryButton>
        <TextButton onClick={lukk}>Avbryt</TextButton>
      </div>
    </div>
  );
}
