import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Ikon } from "../../ikoner";
import { avtalerQuery, kunderQuery, stederQuery } from "../../lib/drift";
import { linjeTekst } from "../../lib/tekst";
import { Empty, ErrorText, hovedKnappKlasse, Laster, PageHeader, SecondaryButton, Tom } from "../../ui";
import { passer } from "../../Velger";
import { kundeTyper } from "./felles";
import { KundeImport } from "./KundeImport";
import { useSnarvei } from "../../lib/snarvei";

export function Kunder() {
  const tilNy = useNavigate();
  useSnarvei("n", () => tilNy({ to: "/kunder/$id", params: { id: "ny" } }));
  const kunder = useQuery(kunderQuery);
  const avtaler = useQuery(avtalerQuery);
  const steder = useQuery(stederQuery);
  const [sok, setSok] = useState("");
  const [visArkiv, setVisArkiv] = useState(false);
  const [importerer, setImporterer] = useState(false);

  const rader = useMemo(() => {
    const s = sok.trim();
    return (kunder.data ?? [])
      .filter((k) => visArkiv || !k.archived)
      .filter((k) => passer({ id: k.id, navn: k.name, detalj: `${k.address ?? ""} ${k.customer_number ?? ""} ${k.email ?? ""} ${k.phone ?? ""}` }, s))
      .map((k) => ({
        kunde: k,
        steder: (steder.data ?? []).filter((x) => x.customer_id === k.id && !x.archived).length,
        avtale: (avtaler.data ?? []).find((a) => a.customer_id === k.id && !a.archived),
      }));
  }, [kunder.data, steder.data, avtaler.data, sok, visArkiv]);

  if (kunder.isSuccess && kunder.data.length === 0)
    return (
      <div className="space-y-5">
        <PageHeader title="Kunder og avtaler" />
        <Tom
          ikon="kunder"
          tittel="Legg inn den første kunden"
          handling={
            <Link to="/kunder/$id" params={{ id: "ny" }} className={hovedKnappKlasse}>
              <Ikon navn="pluss" />
              Ny kunde
            </Link>
          }
          ekstra={
            <SecondaryButton onClick={() => setImporterer(true)}>
              <Ikon navn="dokument" />
              Importer kundelisten
            </SecondaryButton>
          }
        >
          Kunden er den som betaler: kommune, borettslag eller bedrift. Knytt steder og en prisavtale til kunden, så får du fakturagrunnlag av turene.
        </Tom>
        {importerer && <KundeImport lukk={() => setImporterer(false)} />}
      </div>
    );

  return (
    <div className="space-y-5">
      <PageHeader title="Kunder og avtaler">
        <div className="flex flex-wrap gap-2">
        <SecondaryButton className="h-14" onClick={() => setImporterer(true)}>
          <Ikon navn="dokument" />
          Importer
        </SecondaryButton>
        <Link
          to="/kunder/$id"
          params={{ id: "ny" }}
          className="inline-flex h-14 items-center gap-2 rounded-control bg-action px-5 font-semibold text-on-action"
        >
          <Ikon navn="pluss" />
          Ny kunde
        </Link>
        </div>
      </PageHeader>
      {importerer && <KundeImport lukk={() => setImporterer(false)} />}
      <ErrorText>{kunder.error?.message}</ErrorText>
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative block min-w-0 max-w-md flex-[1_1_220px]">
          <span className="sr-only">Søk</span>
          <Ikon navn="sok" className="absolute top-3.5 left-3 text-muted" />
          <input
            value={sok}
            onChange={(e) => setSok(e.target.value)}
            placeholder="Søk på navn eller adresse"
            className="h-12 w-full rounded-control border border-line bg-bg pr-3 pl-10 text-text outline-none focus:border-link"
          />
        </label>
        <label className="flex min-h-12 items-center gap-2 text-muted">
          <input type="checkbox" className="size-5 accent-[var(--sd-link)]" checked={visArkiv} onChange={(e) => setVisArkiv(e.target.checked)} />
          Vis arkiverte
        </label>
      </div>
      <section className="overflow-x-auto rounded-card bg-surface">
        <ul className="divide-y divide-line md:hidden">
          {rader.map(({ kunde, steder, avtale }) => (
            <li key={kunde.id}>
              <Link to="/kunder/$id" params={{ id: kunde.id }} className="flex min-h-12 items-start gap-3 px-4 py-3 hover:bg-raised">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{kunde.name}</div>
                  <div className="truncate text-sm text-muted">
                    {[kundeTyper.find((t) => t.verdi === kunde.kind)?.navn, steder === 1 ? "1 sted" : `${steder} steder`, kunde.customer_number && `Kundenr. ${kunde.customer_number}`]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                  <div className="truncate text-sm text-muted">
                    {avtale ? avtale.lines.map(linjeTekst).join(" + ") : <span className="text-warn">Mangler avtale</span>}
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
        <table className="hidden w-full border-collapse md:table">
          <thead>
            <tr className="text-left text-[13px] text-muted">
              <th className="px-4 py-3.5 font-semibold">Kunde</th>
              <th className="px-4 py-3.5 font-semibold">Type</th>
              <th className="px-4 py-3.5 font-semibold">Steder</th>
              <th className="px-4 py-3.5 font-semibold">Avtale</th>
            </tr>
          </thead>
          <tbody>
            {rader.map(({ kunde, steder, avtale }) => (
              <tr key={kunde.id} className="border-t border-line hover:bg-raised">
                <td className="px-4 py-3">
                  <Link to="/kunder/$id" params={{ id: kunde.id }} className="font-semibold text-link hover:underline">
                    {kunde.name}
                  </Link>
                  <div className="text-sm text-muted">
                    {[kunde.customer_number && `Kundenr. ${kunde.customer_number}`, kunde.address].filter(Boolean).join(" · ")}
                  </div>
                </td>
                <td className="px-4 py-3 text-muted">{kundeTyper.find((t) => t.verdi === kunde.kind)?.navn}</td>
                <td className="tall px-4 py-3">{steder}</td>
                <td className="px-4 py-3 text-muted">
                  {avtale ? avtale.lines.map(linjeTekst).join(" + ") : <span className="text-warn">Mangler avtale</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {kunder.isPending && <Laster ramme={false} />}
        {kunder.isSuccess && rader.length === 0 && (
          <Empty>Ingen treff.</Empty>
        )}
      </section>
    </div>
  );
}
