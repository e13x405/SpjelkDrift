// «Bør ordnes» på Hjem: det lederen kan rydde opp i mens det er rolig. Alt som kan løses, løses rett i raden.
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { Ikon, type IkonNavn } from "../../ikoner";
import { avtaltTekst, gjeldendeAvtaler } from "../../lib/avtaler";
import { avsluttTur, avtalerQuery, kunderQuery, perAvvik, ruterDatoQuery, settOrdnet, stederQuery, turAvvikQuery, turQuery } from "../../lib/drift";
import { avvikNavn, datoOgKlokke, klokke } from "../../lib/tekst";
import { isoDato, plussDager } from "../../lib/timer";
import type { LiveTur, Rute, Sted, Tur, TurAvvik, TurOppsummering } from "../../lib/typer";
import { ErrorText, SecondaryButton, TextButton } from "../../ui";
import { Velger } from "../../Velger";
import { Bilde } from "../kjerne/Bilder";
import { useLeggPaRute } from "../kunder/leggPaRute";
import { useAvklar } from "./Avklar";
import { useSettSjafor, useSjaforer } from "./RuteRad";
import { sjekkTekst } from "./Turlogg";

const dag = (iso: string) => {
  const d = isoDato(new Date(iso));
  if (d === isoDato(new Date())) return "i dag";
  if (d === isoDato(plussDager(new Date(), -1))) return "i går";
  return new Date(iso).toLocaleDateString("nb-NO", { weekday: "long", day: "numeric", month: "long" });
};

export type Stopp = { tur: Tur; stopp: Tur["stops"][number] };

export interface Oppgaver {
  klar: boolean;
  antall: number;
  glemte: LiveTur[];
  utenSjafor: Rute[];
  sjekk: Stopp[];
  /** Avvik sjåførene har tatt bilde av, med bildene av hvert. */
  avvik: TurAvvik[][];
  utenRute: Sted[];
  /** Kunder uten avtale som gjelder nå. */
  utenAvtale: number;
}

/** Samler det som bør ordnes. Steder uten rute og kunder uten avtale kan slås av i «Tilpass». */
export function useOppgaver({ glemte, turer, visMangler }: { glemte: LiveTur[]; turer: TurOppsummering[]; visMangler: boolean }): Oppgaver {
  const ruter = useQuery(ruterDatoQuery(isoDato(new Date())));
  const steder = useQuery(stederQuery);
  const kunder = useQuery({ ...kunderQuery, enabled: visMangler });
  const avtaler = useQuery({ ...avtalerQuery, enabled: visMangler });
  const avvik = useQuery({ ...turAvvikQuery, refetchInterval: 60_000 });
  // Hvilke steder det gjelder står bare i selve turen.
  const detaljer = useQueries({ queries: turer.filter((t) => t.to_check > 0).map((t) => turQuery(t.id)) });

  const aktive = (ruter.data ?? []).filter((r) => !r.archived && r.site_ids.length > 0);
  const paRute = new Set((ruter.data ?? []).filter((r) => !r.archived).flatMap((r) => r.site_ids));
  const ut = {
    glemte,
    utenSjafor: aktive.filter((r) => !r.assignment.user_id && !r.assignment_for_date?.user_id),
    sjekk: detaljer.flatMap(({ data: tur }) => (tur ? tur.stops.filter((s) => s.check && s.check !== "gps_mangler").map((stopp) => ({ tur, stopp })) : [])),
    avvik: perAvvik(avvik.data ?? []),
    // Uten ruter er det ruta som mangler, ikke stedene.
    utenRute: visMangler && ruter.isSuccess && aktive.length > 0 ? (steder.data ?? []).filter((s) => !s.archived && !paRute.has(s.id)) : [],
    // Bruker de ikke avtaler i det hele tatt, er det ikke noe som mangler.
    utenAvtale: visMangler && avtaler.data?.length ? (kunder.data ?? []).filter((k) => !k.archived && !avtaltTekst(gjeldendeAvtaler(avtaler.data, k.id))).length : 0,
  };
  return {
    ...ut,
    klar: ruter.isFetched && steder.isFetched && avvik.isFetched && (!visMangler || (kunder.isFetched && avtaler.isFetched)) && detaljer.every((d) => d.isFetched),
    antall: ut.glemte.length + ut.utenSjafor.length + ut.sjekk.length + ut.avvik.length + (ut.utenRute.length > 0 ? 1 : 0) + (ut.utenAvtale > 0 ? 1 : 0),
  };
}

/** Mens det brøytes, vises bare det som haster: turer som aldri ble avsluttet. */
export function OppgaveListe({ o, bareHaster = false }: { o: Oppgaver; bareHaster?: boolean }) {
  const [alle, setAlle] = useState(false);
  const rader = [
    ...o.glemte.map((t) => <GlemtRad key={t.trip_id} t={t} />),
    ...(bareHaster
      ? []
      : [
          ...o.avvik.map((a) => <AvvikRad key={a[0]!.id} bilder={a} />),
          ...o.utenSjafor.map((r) => <UtenSjaforRad key={r.id} r={r} />),
          ...o.sjekk.map((s) => <SjekkRad key={s.tur.id + s.stopp.site_id} {...s} />),
          ...(o.utenRute.length > 0 ? [<UtenRuteRad key="uten-rute" steder={o.utenRute} />] : []),
          ...(o.utenAvtale > 0 ? [<UtenAvtaleRad key="uten-avtale" antall={o.utenAvtale} />] : []),
        ]),
  ];
  if (rader.length === 0) return null;
  const vist = alle || rader.length <= 6 ? rader : rader.slice(0, 5);
  return (
    <section className="space-y-2">
      <h2 className="px-4 text-sm font-semibold text-muted">{bareHaster ? "Trenger deg" : "Bør ordnes"}</h2>
      <ul className="divide-y divide-line rounded-card bg-surface">
        {vist}
        {vist.length < rader.length && (
          <li>
            <TextButton className="min-h-14 w-full px-4" onClick={() => setAlle(true)}>
              Vis {rader.length - vist.length} til
            </TextButton>
          </li>
        )}
      </ul>
    </section>
  );
}

function Rad({ ikon, tittel, under, feil, children }: { ikon: IkonNavn; tittel: ReactNode; under: ReactNode; feil?: string; children: ReactNode }) {
  return (
    <li className="flex gap-3 px-4 py-4">
      <Ikon navn={ikon} className="mt-0.5 shrink-0 text-muted" />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-5 gap-y-3">
        <div className="min-w-0 flex-[1_1_16rem]">
          <div className="font-semibold">{tittel}</div>
          <div className="text-sm text-muted">{under}</div>
        </div>
        <div className="flex flex-wrap items-center gap-2">{children}</div>
        {feil && (
          <div className="w-full">
            <ErrorText>{feil}</ErrorText>
          </div>
        )}
      </div>
    </li>
  );
}

function UtenAvtaleRad({ antall }: { antall: number }) {
  return (
    <Rad ikon="signer" tittel={`${antall} ${antall === 1 ? "kunde" : "kunder"} mangler avtale`} under="Ingen avtale som gjelder nå">
      <Link to="/kunder" search={{ vis: "uten-avtale" }} className="inline-flex h-12 items-center rounded-control border border-line bg-bg px-5 font-medium hover:bg-raised">
        Se kundene
      </Link>
    </Rad>
  );
}

function GlemtRad({ t }: { t: LiveTur }) {
  const qc = useQueryClient();
  // Turen sluttet trolig da bilen stoppet, ikke nå.
  const slutt = t.still_since ?? t.position_at ?? t.started_at;
  const avslutt = useMutation({ meta: { melding: "Turen er avsluttet" }, mutationFn: () => avsluttTur(t.trip_id, slutt), onSuccess: () => qc.invalidateQueries() });
  return (
    <Rad
      ikon="klokke"
      feil={avslutt.error?.message}
      tittel={`${t.user_name.split(" ")[0]} har trolig glemt å avslutte turen`}
      under={`${t.route_name ?? "Uten rute"} · startet ${dag(t.started_at)} ${klokke(t.started_at)} · ${t.still_since ? "sto stille fra" : "sist sett"} ${klokke(slutt)}`}
    >
      <SecondaryButton disabled={avslutt.isPending} onClick={() => avslutt.mutate()}>
        Avslutt fra {klokke(slutt)}
      </SecondaryButton>
    </Rad>
  );
}

function UtenSjaforRad({ r }: { r: Rute }) {
  const sjaforer = useSjaforer();
  const sett = useSettSjafor();
  return (
    <Rad ikon="rute" feil={sett.error?.message} tittel={`${r.name} har ingen sjåfør`} under={`${r.site_ids.length} ${r.site_ids.length === 1 ? "sted" : "steder"} · den du velger blir fast sjåfør`}>
      <div className="w-60 max-w-full">
        <Velger etikett="Velg sjåfør" skjulEtikett plassholder="Velg sjåfør" valg={sjaforer} verdi="" onVelg={(id) => id && sett.mutate({ rute: r, sjafor: id, dato: null })} />
      </div>
    </Rad>
  );
}

function SjekkRad({ tur, stopp }: Stopp) {
  const { feil, knapper } = useAvklar(tur.id, stopp);
  return (
    <Rad
      ikon="punkt"
      feil={feil}
      tittel={`Ble ${stopp.name} kjørt?`}
      under={
        <>
          {sjekkTekst[stopp.check!]}{" "}
          <Link to="/turlogg" search={{ id: tur.id }} className="text-link hover:underline">
            {tur.user_name.split(" ")[0]} {dag(tur.started_at)}, se turen
          </Link>
        </>
      }
    >
      {knapper}
    </Rad>
  );
}

/** Bildet åpnes stort ved trykk. Et avvik som er ordnet, kan åpnes igjen i Turlogg. */
function AvvikRad({ bilder }: { bilder: TurAvvik[] }) {
  const a = bilder[0]!;
  const qc = useQueryClient();
  const ordnet = useMutation({
    meta: { melding: "Avviket er merket som ordnet" },
    mutationFn: () => settOrdnet(bilder.map((b) => b.id), true),
    // Også når bare noen av bildene ble lagret.
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: turAvvikQuery.queryKey }), qc.invalidateQueries({ queryKey: turQuery(a.trip_id).queryKey })]),
  });
  const hva = a.kind && a.kind !== "annet" ? avvikNavn[a.kind] : "Avvik";
  return (
    <Rad
      ikon="kamera"
      feil={ordnet.error?.message}
      tittel={a.site_name ? `${hva}: ${a.site_name}` : `${hva} underveis`}
      under={
        <>
          {a.user_name.split(" ")[0]} {dag(a.taken_at)} {klokke(a.taken_at)}
          {bilder.length > 1 && `, ${bilder.length} bilder`},{" "}
          <Link to="/turlogg" search={{ id: a.trip_id }} className="text-link hover:underline">
            se turen
          </Link>
        </>
      }
    >
      {bilder.slice(0, 3).map((b) => (
        <Bilde
          key={b.id}
          id={b.id}
          className="h-12 w-16"
          blant={bilder.map((x) => ({
            id: x.id,
            tittel: hva,
            fakta: [
              ["Sted", x.site_name ?? "Underveis"],
              ["Tatt", datoOgKlokke(x.taken_at, { weekday: "long", day: "numeric", month: "long" })],
              ["Sjåfør", x.user_name],
              ["Oppfølging", "Ikke ordnet"],
            ],
            punkt: x.lat != null && x.lon != null ? { lat: x.lat, lon: x.lon, forklaring: "Der sjåføren satte nålen." } : undefined,
            lenke: (
              <Link to="/turlogg" search={{ id: x.trip_id }} className="inline-flex min-h-12 items-center font-semibold text-link hover:underline">
                Se turen
              </Link>
            ),
          }))}
        />
      ))}
      <SecondaryButton disabled={ordnet.isPending} onClick={() => ordnet.mutate()}>
        Ordnet
      </SecondaryButton>
    </Rad>
  );
}

const VIS_STEDER = 5;

function UtenRuteRad({ steder }: { steder: Sted[] }) {
  const [apen, setApen] = useState(false);
  const ruter = useQuery(ruterDatoQuery(isoDato(new Date())));
  const legg = useLeggPaRute();
  const valg = (ruter.data ?? []).filter((r) => !r.archived).map((r) => ({ id: r.id, navn: r.name }));
  return (
    <>
      <Rad ikon="punkt" feil={legg.error?.message} tittel={`${steder.length} ${steder.length === 1 ? "sted" : "steder"} er ikke på noen rute`} under={steder.length === 1 ? `${steder[0].name} blir ikke kjørt før det står på en rute` : "De blir ikke kjørt før de står på en rute"}>
        <SecondaryButton aria-expanded={apen} onClick={() => setApen((v) => !v)}>
          {apen ? "Lukk" : "Velg rute"}
        </SecondaryButton>
      </Rad>
      {apen &&
        steder.slice(0, VIS_STEDER).map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
            <div className="min-w-0 flex-[1_1_16rem]">
              <Link to="/steder/$id" params={{ id: s.id }} className="block truncate font-semibold hover:underline">
                {s.name}
              </Link>
              <div className="truncate text-sm text-muted">{[s.customer_name, s.address].filter(Boolean).join(" · ")}</div>
            </div>
            <div className="w-60 max-w-full">
              <Velger etikett={`Rute til ${s.name}`} skjulEtikett plassholder="Velg rute" valg={valg} verdi="" onVelg={(id) => id && legg.mutate({ ruteId: id, stedId: s.id })} />
            </div>
          </li>
        ))}
      {apen && steder.length > VIS_STEDER && (
        <li>
          <Link to="/kunder" search={{ vis: "uten-rute" }} className="flex min-h-14 items-center px-4 font-medium text-link hover:bg-raised">
            Se alle {steder.length}
          </Link>
        </li>
      )}
    </>
  );
}
