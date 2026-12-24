// Hjem for ledere i bedrifter som bare har Sesong. De andre får HjemArbeider. Kartet fyller siden, og ett panel sier det
// viktigste. Siden følger det som skjer, uten at den lastes på nytt:
// - Er noen ute, viser kartet bilene, og panelet hvor mye som er igjen.
// - Er noen kalt ut, står svarene øverst til alle er ute.
// - Er ingen ute, svarer panelet på om dere er klare til neste snøfall. Det som bør ordnes og siste brøyting er ett trykk unna.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { aFakturereQuery, antallSvar, snofallQuery, visDager } from "../../lib/afakturere";
import { liveQuery, ruterDatoQuery, turloggQuery } from "../../lib/drift";
import { useHjemKort, type HjemKort } from "../../lib/hjem";
import { erGlemt, gjenstar, hvor, igjen, overskrift, sorterTurer, varsel } from "../../lib/live";
import { klokke, visBelop, visMinutter } from "../../lib/tekst";
import { isoDato, plussDager } from "../../lib/timer";
import type { LiveTur, Rute, TurOppsummering } from "../../lib/typer";
import { utkallMangler, utkallOverskrift, utkallRader } from "@spjelkdrift/api";
import { utkallQuery } from "../../lib/utkall";
import { Ikon } from "../../ikoner";
import { Profilbilde } from "../../Profilbilde";
import { ErrorText, hovedKnappKlasse, Laster, TextButton, Utvid } from "../../ui";
import { Tavle } from "../utkall/Tavle";
import { HjemKart, type Kartinnhold } from "./HjemKart";
import { Hurtiglenker } from "./Hurtiglenker";
import { KomIGang, useKomIGang } from "./KomIGang";
import { Oppdatert, useVakt } from "./Live";
import { FerdigRad, radKlasse, Stedene } from "./LiveListe";
import { OppgaveListe, useOppgaver } from "./Oppgaver";
import { ByttSjafor, RuteRad } from "./RuteRad";
import { TilpassHjem } from "./TilpassHjem";

// Det som kan slås av. «Bør ordnes» kan ikke det, for da ville siden si at alt er klart når det ikke er det.
const DELER: HjemKort[] = [
  { id: "kjorer", navn: "Hvem kjører", app: "felles", storrelse: "stor" },
  { id: "siste-broyting", navn: "Siste brøyting", app: "felles", storrelse: "stor" },
  { id: "uten-rute", navn: "Si fra om steder uten rute og kunder uten avtale", app: "felles", storrelse: "stor" },
];
/** Turer som slutter så nær hverandre, er samme brøyting. */
const SAMME_VAKT_MS = 12 * 3600_000;
/** Flere ruter enn dette brettes sammen. */
const MAKS_RUTER = 6;

type Visning = "hoved" | "ordne" | "siste" | "kom-i-gang" | "tilpass";

export function HjemSesong({ orgId, brukerId }: { orgId: string; brukerId: string }) {
  const qc = useQueryClient();
  const live = useQuery(liveQuery);
  const idag = isoDato(new Date());
  const ruter = useQuery({ ...ruterDatoQuery(idag), refetchInterval: 60_000 });
  const logg = useQuery({ ...turloggQuery(isoDato(plussDager(new Date(), -6)), idag), refetchInterval: 60_000 });
  const deler = useHjemKort(brukerId, orgId, DELER);
  const [visning, setVisning] = useState<Visning>("hoved");
  const [valgt, setValgt] = useState<string | null>(null);
  const [pekt, setPekt] = useState<string | null>(null);
  function velg(id: string) {
    setValgt((v) => (v === id ? null : id));
    // Radene flytter seg når en åpnes eller lukkes, uten at musa sier fra om det.
    setPekt(null);
  }

  const ute = useMemo(() => sorterTurer((live.data ?? []).filter((t) => !erGlemt(t))), [live.data]);
  const glemte = useMemo(() => (live.data ?? []).filter(erGlemt), [live.data]);
  const utkall = useQuery(utkallQuery(isoDato(plussDager(new Date(), -1))));
  // Utkall som pågår, med det som ennå ikke er ute på veien. Når alle kjører, er det kartet som teller.
  const pagar = (utkall.data ?? []).filter((u) => u.active).map((u) => ({ u, rader: utkallRader(u) })).filter((x) => x.rader.some((r) => r.tilstand !== "ute" && r.tilstand !== "ferdig"));
  const o = useOppgaver({ glemte, turer: logg.data ?? [], visMangler: !deler.skjult("uten-rute") });

  // Når noen starter eller avslutter, er turloggen ny også.
  const antall = live.data?.length;
  const forrige = useRef(antall);
  useEffect(() => {
    if (forrige.current !== undefined && forrige.current !== antall) void qc.invalidateQueries({ queryKey: ["turlogg"] });
    forrige.current = antall;
  }, [antall, qc]);

  // De uten sjåfør først, for det er dem lederen må gjøre noe med.
  const aktive = useMemo(() => {
    const uten = (r: Rute) => (r.site_ids.length > 0 && !(r.assignment_for_date ?? r.assignment).user_id ? 0 : 1);
    return (ruter.data ?? []).filter((r) => !r.archived).sort((a, b) => uten(a) - uten(b));
  }, [ruter.data]);
  const vakt = useMemo(() => sisteVakt(logg.data ?? []), [logg.data]);
  // Rutene i et utkall står i tavla med sjåføren sin.
  const iUtkall = pagar.flatMap((x) => x.u.routes.map((r) => r.route_id));
  const broytes = ute.length > 0;
  const klar = live.isFetched && ruter.isFetched && logg.isFetched && utkall.isFetched && (broytes || o.klar);
  const ny = ruter.isSuccess && aktive.length === 0;
  const utenSjafor = aktive.filter((r) => r.site_ids.length > 0 && !(r.assignment_for_date ?? r.assignment).user_id);
  const feil = live.error?.message ?? ruter.error?.message ?? logg.error?.message;
  const komIGang = useKomIGang(orgId);
  // Begynner noen å kjøre mens man ser på noe annet, er det bilene som gjelder.
  const vis: Visning = broytes || (visning === "siste" && !vakt) || (visning === "kom-i-gang" && !komIGang) ? "hoved" : visning;
  useEffect(() => {
    setValgt(null);
    setPekt(null);
  }, [broytes, vis]);

  const tittel = !klar
    ? "Hjem"
    : live.isError
      ? "Får ikke kontakt med serveren"
      : broytes
        ? (utkallMangler(pagar.flatMap((x) => x.rader)) ?? overskrift(ute))
        : pagar.length > 0
          ? utkallOverskrift(pagar.flatMap((x) => x.rader))
          : ny
            ? "Lag den første ruta"
            : utenSjafor.length === 1
              ? `${utenSjafor[0]!.name} mangler sjåfør`
              : utenSjafor.length > 1
                ? `${utenSjafor.length} ruter mangler sjåfør`
                : "Klar til neste snøfall";

  const innhold: Kartinnhold = broytes
    ? { type: "ute", turer: ute, valgt, onVelg: velg }
    : vis === "siste" && vakt
      ? { type: "avspilling", turer: vakt.turer }
      : { type: "ruter", ruter: aktive, valgt, pekt, onVelg: velg, onPek: setPekt };

  return (
    // Fyller hele flaten under toppmenyen. Bare panelet blar på store skjermer; på telefon blar siden, med kartet øverst.
    <div className="absolute inset-0 overflow-y-auto pb-24 md:pb-0 lg:overflow-hidden">
      {/* Panelet ligger litt over kartet på telefon, så krediteringen løftes. */}
      <div className="relative h-[44vh] min-h-72 lg:absolute lg:inset-0 lg:h-auto max-lg:[&_.maplibregl-ctrl-bottom-right]:bottom-4!">
        <HjemKart innhold={innhold} />
      </div>
      <div className="relative z-10 -mt-4 rounded-t-card bg-bg lg:absolute lg:top-6 lg:left-6 lg:mt-0 lg:max-h-[calc(100%-3rem)] lg:w-[400px] lg:overflow-y-auto lg:rounded-card lg:border lg:border-line">
        {!klar ? (
          <div className="p-6">
            <h1 className="sr-only">Hjem</h1>
            <Laster ramme={false} />
          </div>
        ) : vis === "ordne" ? (
          <Underside tittel="Bør ordnes" tilbake={() => setVisning("hoved")}>
            {o.antall > 0 ? <OppgaveListe o={o} /> : <p className="px-2 pb-2 text-muted">Alt er ordnet.</p>}
          </Underside>
        ) : vis === "siste" ? (
          <Underside tittel="Siste brøyting" tilbake={() => setVisning("hoved")}>
            <SisteBroyting vakt={vakt!} />
          </Underside>
        ) : vis === "kom-i-gang" ? (
          <Underside tittel="Kom i gang" tilbake={() => setVisning("hoved")}>
            <KomIGang orgId={orgId} utenTittel />
          </Underside>
        ) : vis === "tilpass" ? (
          <div className="p-3">
            <TilpassHjem alle={deler.alle} skjult={deler.skjult} vis={deler.vis} tilbakestill={deler.tilbakestill} lukk={() => setVisning("hoved")} />
          </div>
        ) : (
          <div className="space-y-5 p-5 sm:p-6">
            <h1 aria-live="polite" className="text-3xl leading-tight font-semibold tracking-tight text-balance">
              {tittel}
            </h1>
            <ErrorText>{feil}</ErrorText>
            {broytes && <Framdrift turer={ute} oppdatert={live.dataUpdatedAt} />}
            {pagar.map((x) => (
              <Tavle key={x.u.id} u={x.u} bareVenter={broytes} />
            ))}
            {broytes ? (
              <Ute turer={ute} valgt={valgt} onVelg={velg} iUtkall={iUtkall} forst={<OppgaveListe o={o} bareHaster />} />
            ) : (
              !deler.skjult("kjorer") && <Ruteliste ruter={aktive.filter((r) => !iUtkall.includes(r.id))} valgt={valgt} onVelg={velg} onPek={setPekt} />
            )}
            {ny ? (
              <Link to="/ruter/$id" params={{ id: "ny" }} className={hovedKnappKlasse + " w-full"}>
                Ny rute
              </Link>
            ) : broytes || pagar.length > 0 ? (
              <Link to="/utkall" search={{ nytt: true } as never} className="flex h-14 items-center justify-center rounded-control border border-line bg-bg px-6 font-semibold hover:bg-raised">
                Kall ut flere
              </Link>
            ) : (
              <Link to="/utkall" className={hovedKnappKlasse + " w-full"}>
                Kall ut sjåfører
              </Link>
            )}
            {!broytes && (
              <>
                {(o.antall > 0 || (vakt && !deler.skjult("siste-broyting")) || (komIGang && !ny)) && (
                  <ul className="-mx-3">
                    {o.antall > 0 && <Videre merke={<span className="tall text-sm font-semibold">{o.antall}</span>} tittel="Bør ordnes" onClick={() => setVisning("ordne")} />}
                    {vakt && !deler.skjult("siste-broyting") && (
                      <Videre
                        merke={<Ikon navn="spill" className="size-4" />}
                        tittel="Spill av siste brøyting"
                        under={`${vakt.dag} ${klokke(vakt.start)}–${klokke(vakt.slutt)}`}
                        onClick={() => setVisning("siste")}
                      />
                    )}
                    {komIGang && !ny && (
                      <Videre merke={<Ikon navn="sjekkliste" className="size-4" />} tittel="Kom i gang" under={`${komIGang.done} av ${komIGang.total} steg gjort`} onClick={() => setVisning("kom-i-gang")} />
                    )}
                  </ul>
                )}
                <Hurtiglenker />
                {ny && <KomIGang orgId={orgId} />}
                <TextButton className="-mx-3 -my-2 text-sm !text-muted" onClick={() => setVisning("tilpass")}>
                  Tilpass Hjem
                </TextButton>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** En rad som åpner mer i samme panel. */
function Videre({ merke, tittel, under, onClick }: { merke: ReactNode; tittel: string; under?: string; onClick: () => void }) {
  return (
    <li>
      <button type="button" onClick={onClick} className="flex min-h-14 w-full items-center gap-3 rounded-control px-3 py-2 text-left hover:bg-raised">
        <span aria-hidden={!!under} className="grid size-10 shrink-0 place-items-center rounded-full bg-raised">
          {merke}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{tittel}</span>
          {under && <span className="tall block truncate text-sm text-muted">{under}</span>}
        </span>
        <Ikon navn="neste" className="shrink-0 text-muted" />
      </button>
    </li>
  );
}

function Underside({ tittel, tilbake, children }: { tittel: string; tilbake: () => void; children: ReactNode }) {
  return (
    <div className="p-3">
      <div className="mb-2 flex items-center gap-1">
        <button type="button" autoFocus aria-label="Tilbake til Hjem" onClick={tilbake} className="grid size-12 shrink-0 place-items-center rounded-control hover:bg-raised">
          <Ikon navn="forrige" />
        </button>
        <h1 className="text-xl font-semibold tracking-tight">{tittel}</h1>
      </div>
      {children}
    </div>
  );
}

/** Ett tall mens det brøytes: hvor mye som er igjen, og når det er ferdig. */
function Framdrift({ turer, oppdatert }: { turer: LiveTur[]; oppdatert: number }) {
  const { igjen: rest, totalt } = gjenstar(turer);
  // Et samlet klokkeslett er bare sant når vi har et anslag for alle som har noe igjen.
  const kjorer = turer.filter((t) => igjen(t) > 0 && !t.helps_trip_id);
  const ferdig = kjorer.length > 0 && kjorer.every((t) => t.expected_end) ? kjorer.map((t) => t.expected_end!).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) : null;
  if (totalt === 0) return null;
  const kjort = (totalt - rest) / totalt;
  return (
    <div>
      <div className="flex items-end justify-between gap-3">
        <p className="tall">
          <span className="text-6xl leading-none font-semibold tracking-tighter">{rest}</span>
          <span className="ml-2 text-muted">av {totalt} steder igjen</span>
        </p>
        <p className="tall text-right text-sm text-muted">{ferdig ? `Ferdig ca. ${klokke(ferdig)}` : <Oppdatert tid={oppdatert} />}</p>
      </div>
      <div className="mt-4 h-2 overflow-hidden rounded-full bg-raised" role="progressbar" aria-label="Steder kjørt" aria-valuenow={Math.round(kjort * 100)} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full bg-ok" style={{ width: `${kjort * 100}%` }} />
      </div>
    </div>
  );
}

const ringFarge = { ok: "stroke-ok", warn: "stroke-warn", crit: "stroke-crit" } as const;
const OMKRETS = 2 * Math.PI * 22;

/** Sjåføren med ruta som en ring rundt bildet: ringen lukkes når alt er kjørt. */
function Sjaforring({ tur }: { tur: LiveTur }) {
  const andel = tur.total > 0 ? (tur.total - igjen(tur)) / tur.total : 0;
  return (
    <span className="relative grid size-12 shrink-0 place-items-center">
      <svg aria-hidden viewBox="0 0 48 48" className="absolute inset-0 -rotate-90" fill="none" strokeWidth="3">
        <circle cx="24" cy="24" r="22" className="stroke-line" />
        <circle cx="24" cy="24" r="22" strokeLinecap="round" strokeDasharray={`${andel * OMKRETS} ${OMKRETS}`} className={andel > 0 ? ringFarge[varsel(tur)?.tone ?? "ok"] : "stroke-none"} />
      </svg>
      <Profilbilde brukerId={tur.user_id} navn={tur.user_name} className="size-9 bg-line text-sm" />
    </span>
  );
}

/** De som er ute. Resten av vakta ligger sammenbrettet under. */
function Ute({ turer, valgt, onVelg, iUtkall, forst }: { turer: LiveTur[]; valgt: string | null; onVelg: (id: string) => void; iUtkall: string[]; forst: ReactNode }) {
  const { ferdige, ikkeStartet } = useVakt(turer);
  const venter = ikkeStartet.filter((r) => !iUtkall.includes(r.id));
  return (
    <>
      {forst}
      <ul aria-label="Sjåfører ute" className="-mx-3">
        {turer.map((t) => {
          const v = varsel(t);
          const rest = igjen(t);
          return (
            <li key={t.trip_id} className={t.trip_id === valgt ? "rounded-control bg-surface" : ""}>
              <button type="button" aria-expanded={t.trip_id === valgt} onClick={() => onVelg(t.trip_id)} className="flex min-h-16 w-full items-center gap-3 rounded-control px-3 py-2 text-left hover:bg-raised">
                <Sjaforring tur={t} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{t.user_name}</span>
                  <span className={"tall block truncate text-sm " + (v ? (v.tone === "crit" ? "text-crit" : "text-warn") : "text-muted")}>{v?.tekst ?? hvor(t)}</span>
                </span>
                {t.total > 0 && <span className="tall shrink-0 text-sm font-semibold">{rest === 0 ? "Ferdig" : `${rest} igjen`}</span>}
              </button>
              {t.trip_id === valgt && (
                <>
                  <p className="tall px-4 pt-1 text-sm text-muted">
                    {[t.route_name ?? "Uten rute", v && hvor(t), t.expected_end && `ferdig ca. ${klokke(t.expected_end)}`].filter(Boolean).join(" · ")}
                  </p>
                  <Stedene tur={t} />
                </>
              )}
            </li>
          );
        })}
      </ul>
      {(venter.length > 0 || ferdige.length > 0) && (
        <div>
          {venter.length > 0 && (
            <Utvid tittel={`${venter.length} ${venter.length === 1 ? "rute" : "ruter"} ikke startet`}>
              <ul className="-mx-3">
                {venter.map((r) => (
                  <RuteRad key={r.id} rute={r} leder />
                ))}
              </ul>
            </Utvid>
          )}
          {ferdige.length > 0 && (
            <Utvid tittel={`${ferdige.length} ${ferdige.length === 1 ? "tur" : "turer"} ferdig`}>
              <ul className="-mx-3">
                {ferdige.map((t) => (
                  <FerdigRad key={t.id} tur={t} />
                ))}
              </ul>
            </Utvid>
          )}
        </div>
      )}
    </>
  );
}

/** Rutene med den som kjører i dag. Raden og ruta i kartet følger hverandre, og sjåføren byttes når raden er åpen. */
function Ruteliste({ ruter, valgt, onVelg, onPek }: { ruter: Rute[]; valgt: string | null; onVelg: (id: string) => void; onPek: (id: string | null) => void }) {
  const [alle, setAlle] = useState(false);
  if (ruter.length === 0) return null;
  // En rute som er valgt i kartet, skal synes i lista.
  const vist = alle || ruter.length <= MAKS_RUTER + 1 ? ruter : ruter.filter((r, i) => i < MAKS_RUTER || r.id === valgt);
  return (
    <ul aria-label="Hvem kjører" className="-mx-3">
      {vist.map((r) => {
        const sjafor = r.assignment_for_date ?? r.assignment;
        const apen = r.id === valgt;
        return (
          <li key={r.id} className={apen ? "rounded-control bg-surface" : ""} onMouseEnter={() => onPek(r.id)} onMouseLeave={() => onPek(null)}>
            <button type="button" aria-expanded={apen} onClick={() => onVelg(r.id)} className="flex min-h-14 w-full items-center gap-3 rounded-control px-3 py-2 text-left hover:bg-raised">
              {sjafor.user_name ? (
                <Profilbilde brukerId={sjafor.user_id ?? undefined} navn={sjafor.user_name} className="size-10 bg-line text-sm" />
              ) : (
                <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full border-2 border-dashed border-crit font-semibold text-crit">
                  ?
                </span>
              )}
              <span className="min-w-0 flex-1 truncate font-semibold">{r.name}</span>
              <span className={"max-w-[45%] shrink-0 truncate text-sm " + (sjafor.user_name ? "text-muted" : "text-crit")}>{sjafor.user_name ?? "Velg sjåfør"}</span>
            </button>
            {apen && (
              <>
                <p className="tall px-4 pt-1 pb-2 text-sm text-muted">{omRuta(r)}</p>
                <ByttSjafor rute={r} lukk={() => onVelg(r.id)} />
              </>
            )}
          </li>
        );
      })}
      {vist.length < ruter.length && (
        <li>
          <TextButton onClick={() => setAlle(true)}>Vis alle {ruter.length} rutene</TextButton>
        </li>
      )}
    </ul>
  );
}

function omRuta(r: Rute): string {
  const idag = r.assignment_for_date ?? r.assignment;
  const imorgen = r.nights.find((n) => n.date === isoDato(plussDager(new Date(), 1)))?.assignment;
  const e = r.estimate;
  return [
    `${r.site_ids.length} ${r.site_ids.length === 1 ? "sted" : "steder"}`,
    e.sites_with_time > 0 && e.sites_with_time === e.sites_total && `ca. ${visMinutter(e.minutes)}`,
    idag.equipment_name,
    idag.user_id !== r.assignment.user_id && r.assignment.user_name && `fast er ${r.assignment.user_name}`,
    imorgen && imorgen.user_id !== idag.user_id && `${imorgen.user_name ?? "ingen"} i morgen`,
  ]
    .filter(Boolean)
    .join(" · ");
}

interface Vakt {
  turer: TurOppsummering[];
  start: string;
  slutt: string;
  /** «I dag», «I går» eller ukedagen. */
  dag: string;
}

function sisteVakt(turer: TurOppsummering[]): Vakt | null {
  const ferdige = turer.filter((t) => t.ended_at).sort((a, b) => Date.parse(b.ended_at!) - Date.parse(a.ended_at!));
  if (ferdige.length === 0) return null;
  const slutt = ferdige[0]!.ended_at!;
  const med = ferdige.filter((t) => Date.parse(slutt) - Date.parse(t.ended_at!) < SAMME_VAKT_MS);
  const start = med.reduce((m, t) => (Date.parse(t.started_at) < Date.parse(m) ? t.started_at : m), med[0]!.started_at);
  const dato = isoDato(new Date(start));
  const dag =
    dato === isoDato(new Date()) ? "I dag" : dato === isoDato(plussDager(new Date(), -1)) ? "I går" : new Date(start).toLocaleDateString("nb-NO", { weekday: "long" }).replace(/^./, (c) => c.toUpperCase());
  return { turer: med, start, slutt, dag };
}

function SisteBroyting({ vakt }: { vakt: Vakt }) {
  const steder = vakt.turer.reduce((s, t) => s + t.visited, 0);
  const minutter = vakt.turer.reduce((s, t) => s + (Date.parse(t.ended_at!) - Date.parse(t.started_at)) / 60_000, 0);
  return (
    <>
      <p className="tall px-4 pb-3 text-sm text-muted">
        {vakt.dag} {klokke(vakt.start)}–{klokke(vakt.slutt)} · {steder} {steder === 1 ? "sted" : "steder"} · {visMinutter(minutter)} til sammen
      </p>
      <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
        <AFakturereRad />
        {vakt.turer.map((t) => (
          <FerdigRad key={t.id} tur={t} />
        ))}
      </ul>
    </>
  );
}

/** Hva det siste snøfallet gir, og om noe mangler før summen stemmer. */
function AFakturereRad() {
  const siste = useQuery(snofallQuery).data?.[0];
  const { data } = useQuery({ ...aFakturereQuery(siste?.from ?? "", siste?.to ?? ""), enabled: !!siste });
  if (!siste || !data) return null;
  const mangler = antallSvar(data);
  return (
    <li>
      <Link to="/a-fakturere" className={radKlasse}>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">Å fakturere</span>
          <span className="tall block text-sm text-muted">
            {visDager(siste.from, siste.to)}
            {mangler > 0 && <span className="text-warn"> · {mangler} trenger svar</span>}
          </span>
        </span>
        <span className="tall shrink-0 font-semibold">{visBelop(data.total_ore)}</span>
      </Link>
    </li>
  );
}
