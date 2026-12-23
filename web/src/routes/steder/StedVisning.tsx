// Ett sted, til å lese: når det sist ble brøytet, hvem det hører til, hva som er avtalt og hvilken rute det er på.
// «Endre» åpner skjemaet.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Fragment, useMemo, type ReactNode } from "react";
import { avgrensning, GeoJsonLag, Kart } from "../../kart/Kart";
import { stedLag } from "../../kart/lag";
import { StedMerker } from "../../kart/StedMerker";
import { useApper, useByggtillegg, useRolle } from "../../lib/apper";
import { avtaltTekst, gjeldendeAvtaler } from "../../lib/avtaler";
import { avtalerQuery, ruterQuery } from "../../lib/drift";
import { arbeidMerke, sistTekst, stedMal, stedTypeNavn, visMinutter } from "../../lib/tekst";
import type { Sted } from "../../lib/typer";
import { ErrorText, MedSidekolonne, PageHeader, SecondaryButton, Telefon } from "../../ui";
import { Historikk } from "../Historikk";
import { StedArbeid } from "../kunder/Arbeid";
import { useLeggPaRute } from "../kunder/leggPaRute";
import { BrannvernPanel } from "./BrannvernPanel";
import { ByggetPanel } from "./ByggetPanel";
import { Dokumenter } from "./Dokumenter";
import { Feilmelding } from "./Feilmelding";
import { stedGeometri, stederSomGeoJson } from "./felles";
import { Rapport } from "./Rapport";
import { SisteTurer } from "./SisteTurer";
import { StedFaner, type StedFane } from "./StedFaner";
import { TilSjaforen } from "./TilSjaforen";
import { Vedlikeholdsplan } from "./Vedlikeholdsplan";

export function StedVisning({ sted, fane: valgtFane, endre }: { sted: Sted; fane: StedFane; endre: () => void }) {
  const { bygg, sesong } = useApper();
  const { leder, kanLageRapport } = useRolle();
  const tillegg = useByggtillegg();
  // En fane som hører til noe bedriften ikke har, faller tilbake til oversikten.
  const fane = (valgtFane === "dokumenter" && !bygg) || (valgtFane === "aktivitet" && !tillegg.noen) ? "oversikt" : valgtFane;

  return (
    <div className="space-y-5">
      <PageHeader
        over={
          leder && sted.customer_id ? (
            <Link to="/kunder/$id" params={{ id: sted.customer_id }} className="inline-flex min-h-12 items-center text-link hover:underline">
              ‹ {sted.customer_name}
            </Link>
          ) : (
            <Link to="/kunder" className="inline-flex min-h-12 items-center text-link hover:underline">
              ‹ {leder ? "Steder og kunder" : "Steder"}
            </Link>
          )
        }
        title={sted.name}
      >
        {leder && <SecondaryButton onClick={endre}>Endre stedet</SecondaryButton>}
      </PageHeader>
      <StedFaner stedId={sted.id} aktiv={fane} />
      {sted.archived && <p className="rounded-control bg-warn-bg px-4 py-3 text-sm text-warn">Stedet er arkivert.{leder && " Velg «Endre stedet» for å hente det fram igjen."}</p>}

      {fane === "oversikt" && (
        <MedSidekolonne
          side={
            <>
              <div className="rounded-card bg-surface p-5">
                <SisteTurer stedId={sted.id} />
              </div>
              {bygg && (
                <div className="rounded-card bg-surface p-5">
                  <ByggetPanel stedId={sted.id} />
                </div>
              )}
              {kanLageRapport && (
                <div className="space-y-4 rounded-card bg-surface p-5">
                  <Rapport stedId={sted.id} stedNavn={sted.name} />
                  <Historikk entity="site" id={sted.id} />
                </div>
              )}
            </>
          }
        >
          <Fakta sted={sted} />
          {leder && sesong && !sted.archived && <StedArbeid sted={sted} />}
          <Stedskart sted={sted} />
        </MedSidekolonne>
      )}
      {fane === "sjafor" && <TilSjaforen sted={sted} />}
      {fane === "aktivitet" && (
        <div className="space-y-4 rounded-card bg-surface p-4 md:max-w-2xl">
          {tillegg.feilmelding && <Feilmelding stedId={sted.id} stedNavn={sted.name} />}
          {tillegg.brannvern && <BrannvernPanel stedId={sted.id} stedNavn={sted.name} />}
          {tillegg.vedlikehold && <Vedlikeholdsplan stedId={sted.id} stedNavn={sted.name} />}
        </div>
      )}
      {fane === "dokumenter" && (
        <div className="rounded-card bg-surface p-5">
          <Dokumenter stedId={sted.id} />
        </div>
      )}
    </div>
  );
}

function Fakta({ sted }: { sted: Sted }) {
  const { leder } = useRolle();
  const avtaler = useQuery({ ...avtalerQuery, enabled: leder });
  const ruter = useQuery(ruterQuery);
  const legg = useLeggPaRute();
  const aktive = (ruter.data ?? []).filter((r) => !r.archived);
  const mine = aktive.filter((r) => r.site_ids.includes(sted.id));
  const avtalt = sted.customer_id ? avtaltTekst(gjeldendeAvtaler(avtaler.data ?? [], sted.customer_id), sted.id) : null;
  const tid = sted.plan_minutes ?? sted.typical_minutes;
  const mangler = (tekst: string) => <span className="text-warn">{tekst}</span>;
  const rader: [string, ReactNode][] = [
    ["Sist brøytet", <span className="font-semibold">{sted.last_done_at ? sistTekst(sted.last_done_at, true).replace(/^i/, "I") : "Ikke ennå"}</span>],
    ["Avtalt", avtalt ?? (avtaler.isSuccess && sted.customer_id ? mangler("Mangler avtale") : null)],
    [
      "Rute",
      mine.length > 0 ? (
        mine.map((r, i) => (
          <Fragment key={r.id}>
            {i > 0 && ", "}
            <Link to="/ruter" search={{ rute: r.id }} className="text-link hover:underline">
              {r.name}
            </Link>
          </Fragment>
        ))
      ) : ruter.isSuccess && !sted.archived ? (
        <span className="flex flex-wrap items-center gap-3">
          {mangler("Ikke på rute")}
          {leder && aktive.length > 0 && (
            <select
              aria-label="Legg på rute"
              value=""
              disabled={legg.isPending}
              onChange={(e) => e.target.value && legg.mutate({ ruteId: e.target.value, stedId: sted.id })}
              className="h-12 rounded-control border border-line bg-bg px-3"
            >
              <option value="">Legg på rute</option>
              {aktive.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          )}
        </span>
      ) : null,
    ],
    // Lederen har kunden som lenke øverst på siden.
    ["Kunde", !leder ? sted.customer_name : sted.customer_id ? null : mangler("Ingen kunde er valgt")],
    [
      "Kontakt",
      sted.contact && (
        <>
          {sted.contact.name} <Telefon nr={sted.contact.phone} />
        </>
      ),
    ],
    // Lederen ser og endrer det i kortet under.
    ["Skal ha", !leder ? arbeidMerke(sted) : null],
    ["Adresse", sted.address],
    ["Type", [stedTypeNavn(sted.kind), stedMal(sted)].filter(Boolean).join(", ")],
    ["Tar vanligvis", tid ? visMinutter(tid) : null],
    ["Notat", sted.note && <span className="whitespace-pre-line">{sted.note}</span>],
  ];
  return (
    <section aria-label="Om stedet" className="rounded-card bg-surface p-5">
      <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-6 gap-y-2.5">
        {rader
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <Fragment key={k}>
              <dt className="text-muted">{k}</dt>
              <dd className="min-w-0 break-words">{v}</dd>
            </Fragment>
          ))}
      </dl>
      <ErrorText>{avtaler.error?.message ?? ruter.error?.message ?? legg.error?.message}</ErrorText>
    </section>
  );
}

function Stedskart({ sted }: { sted: Sted }) {
  const data = useMemo(() => stederSomGeoJson([sted]), [sted]);
  const omfang = useMemo(() => avgrensning([stedGeometri(sted)]), [sted]);
  return (
    <div className="flex h-[26rem] flex-col">
      <Kart className="flex-1" avgrens={omfang} sok={false}>
        <GeoJsonLag id="sted" data={data} lag={stedLag("sted")} />
        <StedMerker punkter={sted.points} />
      </Kart>
      {sted.points.some((p) => p.nvdb_id) && <p className="mt-1 px-1 text-[13px] text-muted">Kummer og fartshumper: NVDB, Statens vegvesen (NLOD)</p>}
    </div>
  );
}
