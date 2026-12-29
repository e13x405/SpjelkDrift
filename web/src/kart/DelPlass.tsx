// Del en plass mellom to kunder: korte kutt i kartet, og bitene man velger blir et nytt sted med sin egen kunde.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Geometry } from "geojson";
import { useMemo, type ReactNode } from "react";
import { kunderQuery, lagreSted, leggIListe } from "../lib/drift";
import { visAreal } from "../lib/geo";
import type { Sted, StedInn } from "../lib/typer";
import { ErrorText, Field, PrimaryButton, SecondaryButton } from "../ui";
import { Velger } from "../Velger";
import { punktI } from "./delForm";
import { arealAv, geometriAvFormer } from "./former";
import { GeoJsonLag } from "./Kart";
import { ruteStedLag, tegneLag } from "./lag";
import { Markor } from "./Markor";
import { Punktredigering } from "./Punktredigering";
import type { OmradeForm } from "./OmradeForm";

/** Det som trengs for å dele et lagret sted. */
export interface Deling {
  sted: Sted;
  /** Stedet slik det skal lagres. Skjemaet kan ha endringer som ikke er lagret ennå. */
  inn: StedInn;
  onDelt: (gammel: Sted, ny: Sted) => void;
}

/** Bitene, kuttene og hvem som får hva. */
export function DelKart({ form: o }: { form: OmradeForm }) {
  const { biter, erNy, streker, kutt, apen, navn, gammelNavn } = o.deling;
  const geo = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: biter.map((b, i) => ({ type: "Feature" as const, properties: { tilstand: erNy[i] ? "uten" : "med" }, geometry: geometriAvFormer([b]) })),
    }),
    [biter, erNy],
  );
  const strekGeo = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: [
        ...streker.map((s) => ({ type: "Feature" as const, properties: { del: "form" }, geometry: { type: "LineString" as const, coordinates: s } })),
        // Det første punktet er bare tegnet, uten håndtak. Et håndtak ville tatt imot det neste trykket rett ved siden av.
        ...(apen ? [{ type: "Feature" as const, properties: { del: "form" }, geometry: { type: "Point" as const, coordinates: apen } }] : []),
      ],
    }),
    [streker, apen],
  );
  const punkter = useMemo(() => biter.map(punktI), [biter]);
  return (
    <>
      <GeoJsonLag id="deling" data={geo} lag={ruteStedLag("deling")} />
      <GeoJsonLag id="delestrek" data={strekGeo} lag={tegneLag()} />
      <Punktredigering ringer={kutt} lukket={false} onEndre={(r) => o.deling.settKutt(r, apen)} />
      {/* Mens et kutt settes, er merkelappene borte så de ikke tar imot trykket. */}
      {!apen && biter.length > 1 &&
        punkter.map((p, i) => (
          <Markor key={i} lon={p[0]} lat={p[1]} onKlikk={() => o.deling.bytt(i)}>
            <button type="button" title="Trykk for å bytte hvem biten hører til" className="flex min-h-12 items-center gap-2 rounded-control border border-line bg-surface px-2.5 text-sm font-semibold">
              <span className={"size-3 shrink-0 rounded-full " + (erNy[i] ? "bg-warn" : "bg-action")} />
              <span className="max-w-32 truncate">{erNy[i] ? navn.trim() || "Ny del" : gammelNavn?.trim() || o.deling.sted}</span>
            </button>
          </Markor>
        ))}
    </>
  );
}

/** Det som fylles ut for én av de to delene. Fargen er den samme som i kartet. */
function Delen({ farge, tittel, areal, children }: { farge: string; tittel: string; areal: number; children: ReactNode }) {
  return (
    <fieldset className="space-y-2 border-t border-line pt-3">
      <legend className="sr-only">{tittel}</legend>
      <div className="flex items-center gap-2 text-sm">
        <span className={"size-3 shrink-0 rounded-full " + farge} />
        <span aria-hidden className="min-w-0 flex-1 font-semibold">{tittel}</span>
        <span className="tall">{visAreal(areal)}</span>
      </div>
      {children}
    </fieldset>
  );
}

export function DelPanel({ form: o, deling }: { form: OmradeForm; deling: Deling }) {
  const queryClient = useQueryClient();
  const kunder = useQuery(kunderQuery);
  const { deler, biter, kutt, apen, kunde, navn, gammelKunde, gammelNavn } = o.deling;
  const forKunde = gammelKunde ?? deling.inn.customer_id ?? "";
  const forNavn = gammelNavn ?? deling.inn.name;
  const kundevalg = useMemo(
    () =>
      (kunder.data ?? [])
        .filter((k) => !k.archived || k.id === deling.inn.customer_id)
        .map((k) => ({ id: k.id, navn: k.name, detalj: [k.customer_number, k.address].filter(Boolean).join(" · ") || undefined })),
    [kunder.data, deling.inn.customer_id],
  );
  /** Navnet følger kunden når det er tomt eller er navnet til forrige kunde. */
  function navnEtter(navnNa: string, fraKunde: string, tilKunde: string) {
    const av = (id: string) => kunder.data?.find((k) => k.id === id)?.name ?? "";
    return !navnNa.trim() || navnNa === av(fraKunde) ? av(tilKunde) || navnNa : navnNa;
  }

  // Uten eget navn beholder den gamle navnet sitt, og den nye får det samme med «2» bak.
  const beholdtNavn = forNavn.trim() || deling.inn.name;
  const nyttNavn = navn.trim() || `${beholdtNavn} 2`;
  const del = useMutation({
    meta: { melding: "Plassen er delt" },
    mutationFn: async () => {
      if (!deler) throw new Error("Sett et kutt først");
      const form = (g: Geometry) => ({ geometry: { ...g }, lat: null, lon: null });
      const gammel = await lagreSted(deling.sted.id, { ...deling.inn, name: beholdtNavn, customer_id: forKunde || null, ...form(deler.beholdes) });
      try {
        const ny = await lagreSted(null, {
          name: nyttNavn,
          kind: deling.inn.kind,
          customer_id: kunde || null,
          radius_m: deling.inn.radius_m,
          work: deling.sted.work,
          ...form(deler.ny),
        });
        return { gammel, ny };
      } catch (e) {
        // Ellers ville halve plassen vært borte.
        await lagreSted(deling.sted.id, deling.inn);
        throw e;
      }
    },
    onSuccess: ({ gammel, ny }) => {
      leggIListe(queryClient, "steder", gammel);
      leggIListe(queryClient, "steder", ny);
      o.avbryt();
      deling.onDelt(gammel, ny);
    },
  });

  return (
    <div className="space-y-3 rounded-control border border-line p-3">
      <div className="font-semibold">Del plassen</div>
      <p className="text-sm text-muted">
        {apen
          ? "Trykk på den andre siden av der skillet skal gå."
          : deler
            ? "Trykk på merkelappen på en bit for å bytte hvem den hører til. Flere kutt settes på samme måte."
            : biter.length > 1
              ? "Trykk på merkelappen på biten som skal bli den nye delen."
              : kutt.length
                ? "Plassen henger fortsatt sammen et annet sted. Sett et kutt til der."
                : "Sett et kutt med to trykk, ett på hver side. Det kutter bare der, ikke tvers over hele plassen."}
      </p>
      {kutt.length > 0 && !apen && <p className="text-sm text-muted">Går skillet i vinkel, dra i den lille prikken midt på kuttet.</p>}
      {deler && (
        <>
          <Delen farge="bg-action" tittel="Beholder historikken" areal={arealAv(deler.beholdes)}>
            <Velger etikett="Kunde" tomValg="Ingen kunde" plassholder="Søk kunde" valg={kundevalg} verdi={forKunde} onVelg={(id) => o.deling.sett({ gammelKunde: id, gammelNavn: navnEtter(forNavn, forKunde, id) })} />
            <Field label="Navn" placeholder={deling.inn.name} value={forNavn} maxLength={120} onChange={(e) => o.deling.sett({ gammelNavn: e.target.value })} />
          </Delen>
          <Delen farge="bg-warn" tittel="Ny del" areal={arealAv(deler.ny)}>
            <Velger etikett="Kunde" tomValg="Ingen kunde" plassholder="Søk kunde" valg={kundevalg} verdi={kunde} onVelg={(id) => o.deling.sett({ kunde: id, navn: navnEtter(navn, kunde, id) })} />
            <Field label="Navn" placeholder={`${beholdtNavn} 2`} value={navn} maxLength={120} onChange={(e) => o.deling.sett({ navn: e.target.value })} />
          </Delen>
          <SecondaryButton onClick={o.deling.byttAlle}>Bytt sider</SecondaryButton>
        </>
      )}
      <ErrorText>{del.error?.message}</ErrorText>
      <div className="grid grid-cols-3 gap-2">
        <SecondaryButton onClick={o.tegn.angre} disabled={o.tegn.tom}>
          Angre
        </SecondaryButton>
        <SecondaryButton onClick={o.avbryt}>Avbryt</SecondaryButton>
        <PrimaryButton type="button" onClick={() => del.mutate()} disabled={!deler || del.isPending}>
          Del i to
        </PrimaryButton>
      </div>
    </div>
  );
}
