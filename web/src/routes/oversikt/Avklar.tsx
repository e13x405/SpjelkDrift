// Lederens svar når GPS-en og sjåføren ikke er enige om et sted: ble det kjørt eller ikke? Brukes på Hjem og i Turlogg.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { bekreft } from "../../lib/bekreft";
import { avklarStopp, turQuery } from "../../lib/drift";
import type { Tur } from "../../lib/typer";
import { SecondaryButton } from "../../ui";

export function useAvklar(turId: string, stopp: Tur["stops"][number]) {
  const qc = useQueryClient();
  const avklar = useMutation({
    meta: { melding: "Takk, det er lagret på turen" },
    mutationFn: (done: boolean) => avklarStopp(turId, stopp.site_id, done),
    onSuccess: (ny) => {
      qc.setQueryData(turQuery(turId).queryKey, ny);
      // Svaret endrer også hva kunden skal betale.
      return Promise.all(["turlogg", "a-fakturere", "fakturagrunnlag"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
  });
  const ikkeKjort = async () => {
    const ok = await bekreft({ tekst: `Ble ikke ${stopp.name} kjørt?`, detalj: "Stedet står da som ikke kjørt i turloggen og i rapporten til kunden.", ja: "Ikke kjørt", farlig: false });
    if (ok) avklar.mutate(false);
  };
  return {
    feil: avklar.error?.message,
    knapper: (
      <>
        <SecondaryButton disabled={avklar.isPending} onClick={() => avklar.mutate(true)}>
          Ja, kjørt
        </SecondaryButton>
        <SecondaryButton disabled={avklar.isPending} onClick={() => void ikkeKjort()}>
          Nei
        </SecondaryButton>
      </>
    ),
  };
}
