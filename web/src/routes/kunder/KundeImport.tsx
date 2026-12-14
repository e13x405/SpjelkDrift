// Import av kunder fra regnskapssystemet eller Excel (CSV). Først en prøvekjøring som viser hva som skjer,
// så importen. Valgfritt: et sted (punkt) for hver ny kunde, plassert på adressen via Kartverkets adressesøk.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type { Schemas } from "@spjelkdrift/api";
import { Ikon } from "../../ikoner";
import { sok as finnAdresse } from "../../kart/Adressesok";
import { api } from "../../lib/api";
import { krev, lagreSted } from "../../lib/drift";
import { Badge, ErrorText, PrimaryButton, SecondaryButton, Switch } from "../../ui";
import { kundeTyper } from "./felles";

type Svar = Schemas["CustomerImportResult"];
type Kunde = Schemas["Customer"];

const importer = (fil: File, prov: boolean) =>
  krev(
    api.POST("/api/kunder/import", {
      params: { query: { prov } },
      body: fil as unknown as string,
      bodySerializer: (b) => b as BodyInit,
      headers: { "Content-Type": "text/csv" },
    }),
  );

/** Lager et punkt-sted på kundens adresse. Gir false når adressen ikke finnes i Kartverkets register. */
async function stedForKunde(k: Kunde): Promise<boolean> {
  if (!k.address) return false;
  const [treff] = await finnAdresse(k.address);
  if (!treff) return false;
  await lagreSted(null, {
    // Private kalles opp etter adressen (som sjåføren ser etter), andre etter kunden.
    name: k.kind === "privat" ? k.address.split(",")[0] || k.name : k.name,
    kind: k.kind === "privat" ? "privat" : "naering",
    address: treff.tekst,
    customer_id: k.id,
    lat: treff.lat,
    lon: treff.lon,
  });
  return true;
}

export function KundeImport({ lukk }: { lukk: () => void }) {
  const qc = useQueryClient();
  const velger = useRef<HTMLInputElement>(null);
  const [fil, setFil] = useState<File | null>(null);
  const [steder, setSteder] = useState(true);
  const [fremdrift, setFremdrift] = useState<{ ferdig: number; av: number; ikkeFunnet: Kunde[] } | null>(null);

  const prov = useMutation({ mutationFn: (f: File) => importer(f, true) });
  const kjor = useMutation({
    mutationFn: async () => {
      const svar = await importer(fil!, false);
      if (!svar.dry_run && steder) {
        const medAdresse = svar.created.filter((k) => k.address);
        const ikkeFunnet: Kunde[] = [];
        setFremdrift({ ferdig: 0, av: medAdresse.length, ikkeFunnet });
        // Fire om gangen, så Kartverket ikke får alt på én gang.
        let neste = 0;
        await Promise.all(
          Array.from({ length: Math.min(4, medAdresse.length) }, async () => {
            while (neste < medAdresse.length) {
              const k = medAdresse[neste++];
              const ok = await stedForKunde(k).catch(() => false);
              if (!ok) ikkeFunnet.push(k);
              setFremdrift((f) => f && { ...f, ferdig: f.ferdig + 1, ikkeFunnet: [...ikkeFunnet] });
            }
          }),
        );
      }
      return svar;
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["kunder"] });
      void qc.invalidateQueries({ queryKey: ["steder"] });
    },
  });

  const velg = (f: File | undefined) => {
    if (!f) return;
    setFil(f);
    kjor.reset();
    setFremdrift(null);
    prov.mutate(f);
  };

  const forslag: Svar | undefined = prov.data;
  const nye = forslag?.rows.filter((r) => !r.exists) ?? [];
  const finnes = (forslag?.rows.length ?? 0) - nye.length;
  const ferdig = kjor.data && !kjor.data.dry_run;

  return (
    <section className="space-y-4 rounded-card border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Importer kunder</h2>
          <p className="max-w-2xl text-sm text-muted">
            Ta ut kundelisten fra regnskapssystemet eller Excel som CSV. Første rad må ha overskrifter, minst «Navn». Vi forstår også Kundenr, Adresse, Postnr, Poststed, E-post, Telefon, Org.nr. og
            Type. Kunder som finnes fra før (samme kundenummer eller navn) hoppes over.
          </p>
        </div>
        <button type="button" aria-label="Lukk" onClick={lukk} className="grid size-12 shrink-0 place-items-center rounded-control text-muted hover:bg-raised">
          <Ikon navn="fjern" />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <SecondaryButton onClick={() => velger.current?.click()} disabled={prov.isPending || kjor.isPending}>
          <Ikon navn="dokument" />
          {fil ? "Velg en annen fil" : "Velg CSV-fil"}
        </SecondaryButton>
        {fil && <span className="truncate text-sm text-muted">{fil.name}</span>}
        <input ref={velger} type="file" accept=".csv,text/csv,text/plain" className="hidden" onChange={(e) => { velg(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      <ErrorText>{prov.error?.message ?? kjor.error?.message}</ErrorText>

      {forslag && !ferdig && (
        <>
          {forslag.errors.length > 0 && (
            <div className="space-y-1 rounded-control bg-crit-bg p-3 text-sm">
              <div className="font-semibold text-crit">Rett disse linjene i filen først:</div>
              <ul className="list-inside list-disc">
                {forslag.errors.slice(0, 10).map((e) => (
                  <li key={e.line}>
                    Linje {e.line}: {e.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-sm">
            <span className="font-semibold">{nye.length} nye kunder</span>
            {finnes > 0 && <span className="text-muted"> · {finnes} finnes fra før og hoppes over</span>}
          </p>
          {forslag.rows.length > 0 && (
            <div className="max-h-80 overflow-auto rounded-control border border-line">
              <table className="w-full border-collapse text-sm">
                <thead className="sticky top-0 bg-surface">
                  <tr className="text-left text-[13px] text-muted">
                    <th className="px-3 py-2 font-semibold">Navn</th>
                    <th className="px-3 py-2 font-semibold">Kundenr.</th>
                    <th className="px-3 py-2 font-semibold">Type</th>
                    <th className="px-3 py-2 font-semibold">Adresse</th>
                    <th className="px-3 py-2 font-semibold" />
                  </tr>
                </thead>
                <tbody>
                  {forslag.rows.map((r) => (
                    <tr key={r.line} className={"border-t border-line " + (r.exists ? "text-muted" : "")}>
                      <td className="px-3 py-2 font-semibold">{r.name}</td>
                      <td className="tall px-3 py-2">{r.customer_number ?? "–"}</td>
                      <td className="px-3 py-2">{kundeTyper.find((t) => t.verdi === r.kind)?.navn}</td>
                      <td className="px-3 py-2">{r.address ?? <span className="text-muted">Mangler</span>}</td>
                      <td className="px-3 py-2 text-right">{r.exists ? <Badge>Finnes</Badge> : <Badge tone="info">Ny</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {nye.length > 0 && forslag.errors.length === 0 && (
            <>
              <label className="flex items-center justify-between gap-3 rounded-control border border-line p-3">
                <span>
                  <span className="block font-semibold">Lag et sted for hver ny kunde</span>
                  <span className="block text-sm text-muted">Et punkt på adressen, klart til å tegnes om til vei eller område senere.</span>
                </span>
                <Switch label="Lag et sted for hver ny kunde" checked={steder} onChange={setSteder} />
              </label>
              <PrimaryButton className="sm:w-auto" onClick={() => kjor.mutate()} disabled={kjor.isPending}>
                {kjor.isPending ? (fremdrift ? `Lager steder ${fremdrift.ferdig} av ${fremdrift.av} …` : "Importerer …") : `Importer ${nye.length} kunder`}
              </PrimaryButton>
            </>
          )}
        </>
      )}

      {ferdig && (
        <div className="space-y-2 rounded-control bg-ok-bg p-3 text-sm">
          <div className="font-semibold text-ok">
            {kjor.data!.created.length} kunder er importert
            {fremdrift && ` og ${fremdrift.av - fremdrift.ikkeFunnet.length} steder er laget`}.
          </div>
          {fremdrift && fremdrift.ikkeFunnet.length > 0 && (
            <div>
              Fant ikke adressen til disse, så de har ikke fått sted ennå:
              <ul className="mt-1 flex flex-wrap gap-x-3">
                {fremdrift.ikkeFunnet.map((k) => (
                  <li key={k.id}>
                    <Link to="/kunder/$id" params={{ id: k.id }} className="font-semibold text-link hover:underline">
                      {k.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <SecondaryButton onClick={lukk}>Ferdig</SecondaryButton>
        </div>
      )}
    </section>
  );
}
