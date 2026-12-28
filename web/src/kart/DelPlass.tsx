// Del en plass mellom to kunder: en strek i kartet, og den ene halvdelen blir et nytt sted med sin egen kunde.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Geometry } from "geojson";
import { useMemo } from "react";
import { kunderQuery, lagreSted, leggIListe } from "../lib/drift";
import { midtpunkt, visAreal } from "../lib/geo";
import type { Sted, StedInn } from "../lib/typer";
import { ErrorText, Field, PrimaryButton, SecondaryButton } from "../ui";
import { Velger } from "../Velger";
import { arealAv } from "./former";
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

/** Halvdelene, streken og hvem som får hva. */
export function DelKart({ form: o }: { form: OmradeForm }) {
  const { deler, navn } = o.deling;
  const punkter = o.tegn.omradePunkter;
  const geo = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: deler
        ? [
            { type: "Feature" as const, properties: { tilstand: "med" }, geometry: deler.beholdes },
            { type: "Feature" as const, properties: { tilstand: "uten" }, geometry: deler.ny },
          ]
        : [],
    }),
    [deler],
  );
  const strek = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: punkter.length >= 2 ? [{ type: "Feature" as const, properties: { del: "form" }, geometry: { type: "LineString" as const, coordinates: punkter } }] : [],
    }),
    [punkter],
  );
  /** `flytt` holder de to merkelappene fra hverandre når delene er smale. */
  const merke = (g: Geometry, tekst: string, flytt: string) => {
    const p = midtpunkt(g);
    return p && (
      <Markor lon={p[0]} lat={p[1]}>
        <span className={flytt + " pointer-events-none block max-w-48 truncate rounded-control border border-line bg-surface px-2.5 py-1.5 text-sm font-semibold"}>{tekst}</span>
      </Markor>
    );
  };
  return (
    <>
      <GeoJsonLag id="deling" data={geo} lag={ruteStedLag("deling")} />
      <GeoJsonLag id="delestrek" data={strek} lag={tegneLag()} />
      {punkter.length > 0 && <Punktredigering ringer={[punkter]} lukket={false} onEndre={(r) => o.tegn.settOmrade(r[0])} />}
      {deler && merke(deler.beholdes, o.deling.sted, "-translate-y-8")}
      {deler && merke(deler.ny, navn.trim() || "Ny del", "translate-y-8")}
    </>
  );
}

export function DelPanel({ form: o, deling }: { form: OmradeForm; deling: Deling }) {
  const queryClient = useQueryClient();
  const kunder = useQuery(kunderQuery);
  const { deler, kunde, navn } = o.deling;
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
      if (!deler) throw new Error("Tegn streken først");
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

  const antall = o.tegn.antall;
  return (
    <div className="space-y-3 rounded-control border border-line p-3">
      <div className="font-semibold">Del plassen</div>
      <p className="text-sm text-muted">
        {antall === 0
          ? "Trykk i kartet der skillet starter, og så der det slutter."
          : antall === 1
            ? "Trykk der skillet slutter. Streken går helt ut til kanten av seg selv."
            : deler
              ? "Går skillet i vinkel, trykk flere steder. Dra i punktene for å rette."
              : "Streken deler ikke plassen. Dra i punktene, eller trykk Angre."}
      </p>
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
          <SecondaryButton onClick={o.deling.bytt}>Bytt sider</SecondaryButton>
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
