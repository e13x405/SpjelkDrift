// Dokumenter på en prisavtale: opplastede PDF-er (f.eks. signert avtale) og avtale-PDF laget fra prisene.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { Ikon } from "../../ikoner";
import { dokumenterQuery, hentFil, lagAvtaleDokument, lastOppDokument, slettFil } from "../../lib/drift";
import { Badge, ErrorText, TextButton } from "../../ui";
import { Signering } from "./Signering";
import { bekreft } from "../../lib/bekreft";

const MAKS = 10 * 1024 * 1024;
const storrelse = (b: number) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1).replace(".", ",")} MB` : `${Math.ceil(b / 1024)} kB`);
const dato = (iso: string) => new Date(iso).toLocaleDateString("nb-NO", { day: "numeric", month: "short", year: "numeric" });

export function AvtaleDokumenter({ avtaleId }: { avtaleId: string }) {
  const queryClient = useQueryClient();
  const dokumenter = useQuery(dokumenterQuery(avtaleId));
  const velger = useRef<HTMLInputElement>(null);
  const oppdater = () => queryClient.invalidateQueries({ queryKey: ["dokumenter", avtaleId] });

  const lastOpp = useMutation({
    mutationFn: (fil: File) => {
      if (fil.size > MAKS) throw new Error("Filen er større enn 10 MB.");
      return lastOppDokument(avtaleId, fil);
    },
    onSuccess: oppdater,
  });
  const lag = useMutation({ mutationFn: () => lagAvtaleDokument(avtaleId), onSuccess: oppdater });
  const slett = useMutation({ mutationFn: slettFil, onSuccess: oppdater });
  const hent = useMutation({ mutationFn: (a: { id: string; navn: string; lagre: boolean }) => hentFil(a.id, a.navn, a.lagre) });

  const feil = dokumenter.error ?? lastOpp.error ?? lag.error ?? slett.error ?? hent.error;

  return (
    <div className="mt-2 rounded-control border border-line">
      <div className="flex flex-wrap items-center justify-between gap-1 px-3 pt-2">
        <span className="text-sm font-semibold text-muted">Dokumenter</span>
        <div className="flex flex-wrap">
          <TextButton onClick={() => lag.mutate()} disabled={lag.isPending}>
            <Ikon navn="lagre" />
            {lag.isPending ? "Lager …" : "Lag avtale"}
          </TextButton>
          <TextButton onClick={() => velger.current?.click()} disabled={lastOpp.isPending}>
            <Ikon navn="pluss" />
            {lastOpp.isPending ? "Laster opp …" : "Last opp PDF"}
          </TextButton>
          <input
            ref={velger}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => {
              const fil = e.target.files?.[0];
              if (fil) lastOpp.mutate(fil);
              e.target.value = "";
            }}
          />
        </div>
      </div>
      <div className="px-3 pb-2">
        <ErrorText>{feil?.message}</ErrorText>
      </div>
      {dokumenter.data && dokumenter.data.length > 0 ? (
        <ul className="divide-y divide-line border-t border-line">
          {dokumenter.data.map((d) => (
            <li key={d.id} className="py-1 pr-1 pl-3">
              <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => hent.mutate({ id: d.id, navn: d.filename, lagre: false })}
                  className="block max-w-full truncate text-left font-semibold text-link hover:underline"
                >
                  {d.filename}
                </button>
                <div className="text-xs text-muted">
                  {d.kind === "signert" && (
                    <span className="mr-1 align-middle">
                      <Badge tone="ok">Ferdig signert avtale</Badge>
                    </span>
                  )}
                  {d.kind === "generert" ? "Laget fra avtalen" : d.kind === "signert" ? "Signert av begge" : "Lastet opp"} · {storrelse(d.size_bytes)} · {dato(d.created_at)}
                  {d.created_by_name && ` · ${d.created_by_name}`}
                </div>
              </div>
              <TextButton onClick={() => hent.mutate({ id: d.id, navn: d.filename, lagre: true })}>Last ned</TextButton>
              <button
                type="button"
                aria-label={`Slett ${d.filename}`}
                title="Slett"
                disabled={slett.isPending}
                onClick={() => {
                  void bekreft({ tekst: `Slette «${d.filename}»?`, ja: "Slett" }).then((ok) => ok && slett.mutate(d.id));
                }}
                className="grid size-12 place-items-center rounded-control text-muted hover:bg-raised disabled:opacity-30"
              >
                <Ikon navn="slett" />
              </button>
              </div>
              {(d.kind === "generert" || d.kind === "opplastet") && <Signering filId={d.id} avtaleId={avtaleId} />}
            </li>
          ))}
        </ul>
      ) : (
        dokumenter.isSuccess && <p className="px-3 pb-3 text-sm text-muted">Ingen dokumenter ennå.</p>
      )}
    </div>
  );
}
