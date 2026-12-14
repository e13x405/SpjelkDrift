// Import av steder fra Excel (lagret som CSV), for å komme raskt i gang. Filen sjekkes først,
// og ingenting lagres før alt er i orden. Kunder som mangler, lages; steder som finnes, hoppes over.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../lib/api";
import { importerSteder } from "../../lib/drift";
import { lagreFil } from "../../lib/kjerne";
import { ErrorText, PrimaryButton, SecondaryButton, TextButton } from "../../ui";

/** Eksempelfilen fra serveren, med alle kolonnene den forstår. */
async function lastNedMal() {
  const { data, response } = await api.GET("/api/steder/import/mal.csv", { parseAs: "blob" });
  if (!response.ok || !data) throw new Error(`Kunne ikke hente malen (${response.status})`);
  lagreFil(data as Blob, "steder-mal.csv");
}

const flertall = (n: number, en: string, flere: string) => `${n} ${n === 1 ? en : flere}`;

export function StedImport({ ferdig }: { ferdig: () => void }) {
  const qc = useQueryClient();
  const [fil, setFil] = useState<File | null>(null);
  const sjekk = useMutation({ mutationFn: (f: File) => importerSteder(f, true) });
  const mal = useMutation({ mutationFn: lastNedMal });
  const lagre = useMutation({
    mutationFn: (f: File) => importerSteder(f, false),
    onSuccess: (r) => {
      if (r.errors.length) return;
      void qc.invalidateQueries({ queryKey: ["steder"] });
      void qc.invalidateQueries({ queryKey: ["kunder"] });
    },
  });
  const velg = (f: File | undefined) => {
    if (!f) return;
    setFil(f);
    lagre.reset();
    sjekk.mutate(f);
  };
  const resultat = lagre.data ?? sjekk.data;
  const ferdigLagret = lagre.data && !lagre.data.dry_run;
  const klar = fil && sjekk.data && !sjekk.data.errors.length;

  return (
    <div className="space-y-4 rounded-card border border-line bg-surface p-5">
      <h2 className="text-lg font-bold">Importer steder</h2>
      <p className="text-sm text-muted">
        Lagre regnearket som CSV i Excel («Lagre som» → CSV). Første rad er overskrifter. Kolonnen <b>Sted</b> må være med;{" "}
        <b>Adresse</b>, <b>Kunde</b>, <b>Kundenummer</b>, <b>Type</b> (vei, parkering, næring, privat), <b>Notat</b> og koordinater (
        <b>Breddegrad</b>, <b>Lengdegrad</b>) kan være med. Uten koordinater finner vi stedet fra adressen og setter et punkt; tegn veier
        og områder etterpå.
      </p>
      <TextButton onClick={() => mal.mutate()} disabled={mal.isPending}>Last ned mal</TextButton>
      {!ferdigLagret && (
        <label className="flex min-h-14 cursor-pointer items-center justify-center rounded-control border border-dashed border-line px-4 text-center hover:bg-raised">
          {fil ? fil.name : "Velg CSV-fil"}
          <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => velg(e.target.files?.[0])} />
        </label>
      )}
      {sjekk.isPending && <p className="text-muted">Sjekker filen og slår opp adressene …</p>}
      <ErrorText>{mal.error?.message ?? sjekk.error?.message ?? lagre.error?.message}</ErrorText>
      {resultat && resultat.errors.length > 0 && (
        <div className="rounded-card bg-crit-bg px-4 py-3 text-crit">
          <div className="font-semibold">Rett dette i filen og prøv igjen</div>
          <ul className="mt-1 max-h-64 list-disc overflow-auto pl-5 text-sm">
            {resultat.errors.map((f, i) => (
              <li key={i}>{f.line ? `Linje ${f.line}: ${f.message}` : f.message}</li>
            ))}
          </ul>
        </div>
      )}
      {klar && !ferdigLagret && (
        <p className="text-sm">
          {flertall(sjekk.data.created_sites, "nytt sted", "nye steder")}
          {sjekk.data.created_customers > 0 && ` og ${flertall(sjekk.data.created_customers, "ny kunde", "nye kunder")}`}
          {sjekk.data.skipped > 0 && `. ${flertall(sjekk.data.skipped, "sted finnes", "steder finnes")} fra før og hoppes over`}.
        </p>
      )}
      {ferdigLagret ? (
        <>
          <p className="rounded-card bg-ok-bg px-4 py-3 text-ok">
            {flertall(lagre.data!.created_sites, "sted er", "steder er")} lagt inn
            {lagre.data!.created_customers > 0 && `, og ${flertall(lagre.data!.created_customers, "ny kunde", "nye kunder")}`}.
          </p>
          <SecondaryButton onClick={ferdig}>Lukk</SecondaryButton>
        </>
      ) : (
        <div className="flex flex-wrap gap-3">
          {klar && sjekk.data.created_sites > 0 && (
            <PrimaryButton className="px-6 sm:w-auto" disabled={lagre.isPending} onClick={() => lagre.mutate(fil)}>
              {lagre.isPending ? "Importerer …" : `Importer ${flertall(sjekk.data.created_sites, "sted", "steder")}`}
            </PrimaryButton>
          )}
          <TextButton onClick={ferdig}>Avbryt</TextButton>
        </div>
      )}
    </div>
  );
}
