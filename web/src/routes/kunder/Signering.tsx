// Signering av et avtaledokument: bedriften signerer her, kunden via en lenke bedriften sender selv.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Ikon } from "../../ikoner";
import {
  fullLenke,
  lagSigneringslenke,
  partNavn,
  signerSomBedrift,
  signeringQuery,
  stoppSigneringslenke,
  tidspunkt,
  type Signeringsstatus,
} from "../../lib/avtaler";
import { appRoute } from "../../router";
import { Badge, ErrorText, Field, SecondaryButton, TextButton } from "../../ui";
import { kopier as kopierTekst } from "../../lib/kopier";

const dag = (iso: string) => new Date(iso).toLocaleDateString("nb-NO", { day: "numeric", month: "long" });

export function Signering({ filId, avtaleId }: { filId: string; avtaleId: string }) {
  const { me } = appRoute.useRouteContext();
  const queryClient = useQueryClient();
  const status = useQuery(signeringQuery(filId));
  const [signerer, setSignerer] = useState(false);
  const [navn, setNavn] = useState(me.user.name);
  const [lenke, setLenke] = useState<string | null>(null);
  const [kopiert, setKopiert] = useState(false);

  const sett = (s: Signeringsstatus) => {
    queryClient.setQueryData(signeringQuery(filId).queryKey, s);
    // Når begge har signert, kommer det signerte dokumentet i lista.
    if (s.complete) void queryClient.invalidateQueries({ queryKey: ["dokumenter", avtaleId] });
  };
  const oppdater = () => queryClient.invalidateQueries({ queryKey: signeringQuery(filId).queryKey });

  const signer = useMutation({
    mutationFn: () => signerSomBedrift(filId, navn),
    onSuccess: (s) => {
      sett(s);
      setSignerer(false);
    },
  });
  const lagLenke = useMutation({
    mutationFn: () => lagSigneringslenke(filId),
    onSuccess: (l) => {
      setLenke(fullLenke(l));
      setKopiert(false);
      void oppdater();
    },
  });
  const stopp = useMutation({
    mutationFn: () => stoppSigneringslenke(filId),
    onSuccess: () => {
      setLenke(null);
      void oppdater();
    },
  });

  async function kopier() {
    if (!lenke) return;
    try {
      if (!(await kopierTekst(lenke))) throw new Error("Fikk ikke kopiert");
      setKopiert(true);
    } catch {
      // Uten tilgang til utklippstavlen: merk teksten, så kan den kopieres for hånd.
      document.getElementById(`lenke-${filId}`)?.focus();
    }
  }

  const s = status.data;
  if (!s) return status.error ? <ErrorText>{status.error.message}</ErrorText> : null;
  const bedrift = s.signatures.find((x) => x.party !== "kunde");
  const kunde = s.signatures.find((x) => x.party === "kunde");
  const feil = signer.error ?? lagLenke.error ?? stopp.error;

  return (
    <div className="mt-2 space-y-2 rounded-control bg-raised p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">Signering</span>
        {s.complete ? <Badge tone="ok">Signert av begge</Badge> : <Badge tone="warn">{s.signatures.length} av 2 har signert</Badge>}
      </div>
      <ul className="space-y-1 text-sm">
        {[
          { part: "leverandor", sig: bedrift },
          { part: "kunde", sig: kunde },
        ].map(({ part, sig }) => (
          <li key={part} className="flex flex-wrap gap-x-2">
            <span className="w-20 text-muted">{partNavn(part)}</span>
            {sig ? (
              <span>
                <Ikon navn="lagre" className="mr-1 inline text-ok" />
                {sig.signer_name}, {tidspunkt(sig.signed_at)}
                {sig.ip && <span className="text-muted"> · IP {sig.ip}</span>}
              </span>
            ) : (
              <span className="text-muted">Ikke signert ennå</span>
            )}
          </li>
        ))}
      </ul>
      {s.complete && <p className="text-sm text-muted">Den signerte avtalen med signeringsbevis ligger i dokumentlista.</p>}

      {!bedrift &&
        (signerer ? (
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-48 flex-[1_1_220px]">
              <Field label="Navn på signaturen" value={navn} onChange={(e) => setNavn(e.target.value)} autoFocus />
            </div>
            <SecondaryButton onClick={() => signer.mutate()} disabled={!navn.trim() || signer.isPending}>
              <Ikon navn="signer" />
              {signer.isPending ? "Signerer …" : "Signer"}
            </SecondaryButton>
            <TextButton onClick={() => setSignerer(false)}>Avbryt</TextButton>
          </div>
        ) : (
          <TextButton onClick={() => setSignerer(true)}>
            <Ikon navn="signer" />
            Signer for bedriften
          </TextButton>
        ))}

      {!kunde && (
        <div className="space-y-2">
          {lenke ? (
            <>
              <p className="text-sm">Send lenken til kunden på SMS eller e-post. Den virker i 30 dager.</p>
              <div className="flex flex-wrap gap-2">
                <input
                  id={`lenke-${filId}`}
                  readOnly
                  value={lenke}
                  onFocus={(e) => e.target.select()}
                  className="h-12 min-w-0 flex-[1_1_260px] rounded-control border border-line bg-surface px-3 text-sm text-text"
                />
                <SecondaryButton onClick={kopier}>
                  <Ikon navn="kopier" />
                  {kopiert ? "Kopiert" : "Kopier"}
                </SecondaryButton>
              </div>
            </>
          ) : s.link ? (
            <p className="text-sm text-muted">
              Lenke til kunden laget {dag(s.link.created_at)}, virker til {dag(s.link.expires_at)}.
            </p>
          ) : null}
          <div className="flex flex-wrap">
            <TextButton onClick={() => lagLenke.mutate()} disabled={lagLenke.isPending}>
              <Ikon navn="lenke" />
              {s.link ? "Lag ny lenke" : "Send til kunden"}
            </TextButton>
            {s.link && (
              <TextButton onClick={() => stopp.mutate()} disabled={stopp.isPending}>
                Stopp lenken
              </TextButton>
            )}
          </div>
          {s.link && !lenke && <p className="text-xs text-muted">En ny lenke stopper den gamle.</p>}
        </div>
      )}
      <ErrorText>{feil?.message}</ErrorText>
    </div>
  );
}
