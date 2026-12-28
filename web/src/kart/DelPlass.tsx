// Del en plass mellom to kunder: korte kutt i kartet, og bitene man velger blir et nytt sted med sin egen kunde.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Geometry } from "geojson";
import { useMemo } from "react";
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
  const { biter, erNy, streker, kutt, apen, navn } = o.deling;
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
              <span className="max-w-32 truncate">{erNy[i] ? navn.trim() || "Ny del" : o.deling.sted}</span>
            </button>
          </Markor>
        ))}
    </>
  );
}

export function DelPanel({ form: o, deling }: { form: OmradeForm; deling: Deling }) {
  const queryClient = useQueryClient();
  const kunder = useQuery(kunderQuery);
  const { deler, biter, kutt, apen, kunde, navn } = o.deling;
  const kundevalg = useMemo(
    () =>
      (kunder.data ?? [])
        .filter((k) => !k.archived && k.id !== deling.inn.customer_id)
        .map((k) => ({ id: k.id, navn: k.name, detalj: [k.customer_number, k.address].filter(Boolean).join(" · ") || undefined })),
    [kunder.data, deling.inn.customer_id],
  );
  function velgKunde(id: string) {
    // Navnet følger kunden til man har skrevet noe eget.
    const forrige = kunder.data?.find((k) => k.id === kunde)?.name ?? "";
    const ny = kunder.data?.find((k) => k.id === id)?.name ?? "";
    o.deling.sett({ kunde: id, navn: !navn.trim() || navn === forrige ? ny : navn });
  }

  // Uten eget navn får den nye delen navnet til den gamle med «2» bak.
  const nyttNavn = navn.trim() || `${deling.sted.name} 2`;
  const del = useMutation({
    meta: { melding: "Plassen er delt" },
    mutationFn: async () => {
      if (!deler) throw new Error("Sett et kutt først");
      const form = (g: Geometry) => ({ geometry: { ...g }, lat: null, lon: null });
      const gammel = await lagreSted(deling.sted.id, { ...deling.inn, ...form(deler.beholdes) });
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
          <dl className="space-y-1 text-sm">
            <div className="flex items-center gap-2">
              <span className="size-3 shrink-0 rounded-full bg-action" />
              <dt className="min-w-0 flex-1 truncate">{deling.sted.name} beholder</dt>
              <dd className="tall">{visAreal(arealAv(deler.beholdes))}</dd>
            </div>
            <div className="flex items-center gap-2">
              <span className="size-3 shrink-0 rounded-full bg-warn" />
              <dt className="min-w-0 flex-1 truncate">{navn.trim() || "Ny del"} får</dt>
              <dd className="tall">{visAreal(arealAv(deler.ny))}</dd>
            </div>
          </dl>
          <SecondaryButton onClick={o.deling.byttAlle}>Bytt sider</SecondaryButton>
          <Velger etikett="Kunde for den nye delen" tomValg="Ingen kunde" plassholder="Søk kunde" valg={kundevalg} verdi={kunde} onVelg={velgKunde} />
          <Field label="Navn på den nye delen" placeholder={`${deling.sted.name} 2`} value={navn} maxLength={120} onChange={(e) => o.deling.sett({ navn: e.target.value })} />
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
