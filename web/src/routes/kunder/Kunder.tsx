import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Ikon } from "../../ikoner";
import { useApper } from "../../lib/apper";
import { avtalerQuery, kunderQuery, stederQuery } from "../../lib/drift";
import { linjeTekst } from "../../lib/tekst";
import { Empty, ErrorText, hovedKnappKlasse, Laster, PageHeader, SecondaryButton, Tom } from "../../ui";
import { passer } from "../../Velger";
import type { Kunde } from "../../lib/typer";
import { kundeTyper } from "./felles";
import { KundeImport } from "./KundeImport";
import { useSnarvei } from "../../lib/snarvei";

export function Kunder() {
  const tilNy = useNavigate();
  useSnarvei("n", () => tilNy({ to: "/kunder/$id", params: { id: "ny" } }));
  const { penger } = useApper();
  const kunder = useQuery(kunderQuery);
  const avtaler = useQuery(avtalerQuery);
  const steder = useQuery(stederQuery);
  const [sok, setSok] = useState("");
  const [visArkiv, setVisArkiv] = useState(false);
  const [filter, setFilter] = useState<"alle" | "uten" | Kunde["kind"]>("alle");
  const [sorter, setSorter] = useState<"navn" | "steder">("navn");
  const [importerer, setImporterer] = useState(false);

  const alle = useMemo(
    () =>
      (kunder.data ?? []).map((k) => {
        const mine = (steder.data ?? []).filter((x) => x.customer_id === k.id && !x.archived);
        const avtale = (avtaler.data ?? []).find((a) => a.customer_id === k.id && !a.archived);
        return { kunde: k, steder: mine.length, avtale, stedNavn: mine.map((x) => `${x.name} ${x.address ?? ""}`).join(" ") };
      }),
    [kunder.data, steder.data, avtaler.data],
  );

  // «Søk på alt»: navn, kundenr., adresse, e-post, telefon, notat, avtale og navn/adresse på kundens steder.
  const rader = useMemo(() => {
    const s = sok.trim();
    return alle
      .filter(({ kunde }) => visArkiv || !kunde.archived)
      .filter(({ kunde, avtale }) => filter === "alle" || (filter === "uten" ? !avtale : kunde.kind === filter))
      .filter(({ kunde, avtale, stedNavn }) =>
        passer(
          {
            id: kunde.id,
            navn: kunde.name,
            detalj: [
              kunde.address,
              kunde.customer_number,
              kunde.email,
              kunde.phone,
              kunde.note,
              kundeTyper.find((t) => t.verdi === kunde.kind)?.navn,
              avtale?.name,
              avtale?.lines.map(linjeTekst).join(" "),
              stedNavn,
            ]
              .filter(Boolean)
              .join(" "),
          },
          s,
        ),
      )
      .sort((a, b) => (sorter === "steder" ? b.steder - a.steder : 0) || a.kunde.name.localeCompare(b.kunde.name, "nb"));
  }, [alle, sok, visArkiv, filter, sorter]);

  const aktive = alle.filter((r) => !r.kunde.archived);
  const utenAvtale = aktive.filter((r) => !r.avtale).length;
  const utenSteder = aktive.filter((r) => r.steder === 0).length;
  const filtre = [
    { verdi: "alle" as const, navn: "Alle" },
    { verdi: "uten" as const, navn: "Mangler avtale" },
    ...kundeTyper,
  ];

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
          Kunden er den som betaler: kommune, borettslag eller bedrift. {penger
            ? "Knytt steder og en prisavtale til kunden, så får du fakturagrunnlag av turene."
            : "Knytt steder og en prisavtale til kunden, så ser du hva som er avtalt og når det sist ble brøytet."}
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
      {kunder.isSuccess && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Nokkel navn="Kunder" verdi={aktive.length} />
          <Nokkel navn="Steder" verdi={aktive.reduce((n, r) => n + r.steder, 0)} />
          <Nokkel navn="Mangler avtale" verdi={utenAvtale} varsel={utenAvtale > 0} onClick={() => setFilter("uten")} />
          <Nokkel navn="Uten steder" verdi={utenSteder} varsel={utenSteder > 0} />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative block min-w-0 max-w-xl flex-[1_1_280px]">
          <span className="sr-only">Søk</span>
          <Ikon navn="sok" className="absolute top-3.5 left-3 text-muted" />
          <input
            value={sok}
            onChange={(e) => setSok(e.target.value)}
            placeholder="Søk på alt: navn, adresse, sted, avtale, telefon …"
            className="h-12 w-full rounded-control border border-line bg-bg pr-3 pl-10 text-text outline-none focus:border-link"
          />
        </label>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Filter">
          {filtre.map((f) => (
            <button
              key={f.verdi}
              type="button"
              role="radio"
              aria-checked={filter === f.verdi}
              onClick={() => setFilter(f.verdi)}
              className={"h-12 rounded-full border px-3 text-sm " + (filter === f.verdi ? "border-text bg-bg font-medium" : "border-line hover:bg-raised")}
            >
              {f.navn}
            </button>
          ))}
        </div>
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
              <th className="px-4 py-3.5 font-semibold">
                <button type="button" onClick={() => setSorter(sorter === "steder" ? "navn" : "steder")} className="min-h-12 font-semibold" title="Sorter etter antall steder">
                  Steder{sorter === "steder" ? " ↓" : ""}
                </button>
              </th>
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

function Nokkel({ navn, verdi, varsel, onClick }: { navn: string; verdi: number; varsel?: boolean; onClick?: () => void }) {
  const innhold = (
    <>
      <span className="block text-[13px] text-muted">{navn}</span>
      <span className={"tall block text-2xl font-semibold " + (varsel ? "text-warn" : "")}>{verdi}</span>
    </>
  );
  const klasse = "min-h-12 rounded-card bg-surface px-4 py-3 text-left";
  return onClick && verdi > 0 ? (
    <button type="button" onClick={onClick} className={klasse + " hover:bg-raised"}>
      {innhold}
    </button>
  ) : (
    <div className={klasse}>{innhold}</div>
  );
}
