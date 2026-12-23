// Profilbildet til en person, med initialene når det ikke er lagt inn noe, og knappene for å legge inn, bytte og fjerne.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, type ReactNode } from "react";
import { Ikon } from "./ikoner";
import { orgStore } from "./lib/api";
import { bekreft } from "./lib/bekreft";
import { lastOppProfilbilde, profilbildeQuery, profilbilderQuery, slettProfilbilde } from "./lib/profilbilder";
import { ErrorText, SecondaryButton, TextButton } from "./ui";

/** Første bokstav i fornavn og etternavn. */
export function initialer(navn: string) {
  const d = navn.trim().split(/\s+/);
  return ((d[0]?.[0] ?? "") + (d.length > 1 ? (d[d.length - 1]?.[0] ?? "") : "")).toLocaleUpperCase("nb") || "?";
}

function useVersjon(brukerId: string | undefined) {
  const bilder = useQuery({ ...profilbilderQuery, enabled: !!brukerId && !!orgStore.get() });
  return bilder.data?.find((b) => b.user_id === brukerId)?.version;
}

/** Rundt bilde. `className` styrer størrelse, bakgrunn og skrift. Navnet står alltid ved siden av, så bildet er pynt for skjermlesere. */
export function Profilbilde({ brukerId, navn, className }: { brukerId?: string; navn: string; className: string }) {
  const versjon = useVersjon(brukerId);
  const url = useQuery(profilbildeQuery(brukerId ?? "", versjon));
  return (
    <span aria-hidden className={"grid shrink-0 place-items-center overflow-hidden rounded-full font-semibold " + className}>
      {versjon && url.data ? <img src={url.data} alt="" className="size-full object-cover" /> : initialer(navn)}
    </span>
  );
}

/** Bildet med knappene ved siden av. `children` står over knappene, f.eks. navnet. */
export function ProfilbildeRediger({ brukerId, navn, children }: { brukerId: string; navn: string; children?: ReactNode }) {
  const qc = useQueryClient();
  const velger = useRef<HTMLInputElement>(null);
  const versjon = useVersjon(brukerId);
  const oppdater = () => qc.invalidateQueries({ queryKey: profilbilderQuery.queryKey });
  const lastOpp = useMutation({ meta: { melding: "Profilbildet er lagret" }, mutationFn: (fil: File) => lastOppProfilbilde(brukerId, fil), onSuccess: oppdater });
  const fjern = useMutation({ meta: { melding: "Profilbildet er fjernet" }, mutationFn: () => slettProfilbilde(brukerId), onSuccess: oppdater });
  const opptatt = lastOpp.isPending || fjern.isPending;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-4">
        <Profilbilde brukerId={brukerId} navn={navn} className="size-20 bg-accent-bg text-2xl text-link" />
        <div className="min-w-0 flex-1">
          {children}
          <div className="mt-2 flex flex-wrap gap-2">
            <SecondaryButton disabled={opptatt} onClick={() => velger.current?.click()}>
              {!versjon && <Ikon navn="pluss" />}
              {lastOpp.isPending ? "Lagrer …" : versjon ? "Bytt bilde" : "Legg til bilde"}
            </SecondaryButton>
            {versjon && (
              <TextButton
                disabled={opptatt}
                onClick={async () => (await bekreft({ tekst: "Fjerne profilbildet?", detalj: "Da vises initialene i stedet.", ja: "Fjern" })) && fjern.mutate()}
              >
                Fjern
              </TextButton>
            )}
          </div>
        </div>
      </div>
      <input
        ref={velger}
        type="file"
        accept="image/*"
        aria-label={`Profilbilde for ${navn}`}
        className="hidden"
        onChange={(e) => {
          const fil = e.target.files?.[0];
          if (fil) lastOpp.mutate(fil);
          e.target.value = "";
        }}
      />
      <ErrorText>{lastOpp.error?.message ?? fjern.error?.message}</ErrorText>
    </div>
  );
}
