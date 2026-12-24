// Hjem for alle som ikke er ledere, i bedrifter med Sesong. Siden handler om den som er logget inn, og følger det som skjer:
// - Er du ute, står turen din med det som gjenstår.
// - Er du kalt ut, svarer du her.
// - Ellers ruta di i dag, hvem som kjører de andre, og turene dine den siste uka.
// Hvor kollegene er, ser bare ledere. Derfor hentes ikke Live her.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo, useState, type ReactNode } from "react";
import { Ikon } from "../../ikoner";
import { aktivTurQuery, ruterDatoQuery, stederQuery, turloggQuery } from "../../lib/drift";
import type { Stedkart } from "../../lib/rute";
import { aktivitetNavn, arbeidMerke, grunnNavn, klokke, visMinutter } from "../../lib/tekst";
import { isoDato, plussDager } from "../../lib/timer";
import type { Rute, Sted, Tur, TurOppsummering } from "../../lib/typer";
import { utkallQuery } from "../../lib/utkall";
import { Empty, ErrorText, Laster, PageHeader } from "../../ui";
import { Segmenter } from "../../Velger";
import { Ruteoversikt } from "../ruter/Ruteoversikt";
import { MittSvar } from "../utkall/Utkall";
import { Hurtiglenker } from "./Hurtiglenker";
import { Gruppe, radKlasse } from "./LiveListe";
import { RuteRad } from "./RuteRad";

/** Så lenge etter turen er det den som teller, og ikke at ruta skal kjøres. */
const NYLIG_MS = 12 * 3600_000;
const MAKS_TURER = 5;
const INGEN_STEDER: Stedkart = new Map();

const INGEN: Sted[] = [];

const antallSteder = (n: number) => `${n} ${n === 1 ? "sted" : "steder"}`;
const sjaforIdag = (r: Rute) => r.assignment_for_date ?? r.assignment;

export function HjemArbeider({ megId, kanKjore, children }: { megId: string; kanKjore: boolean; children?: ReactNode }) {
  const idag = isoDato(new Date());
  const tur = useQuery(aktivTurQuery);
  const utkall = useQuery(utkallQuery(isoDato(plussDager(new Date(), -1))));
  const ruter = useQuery({ ...ruterDatoQuery(idag), refetchInterval: 60_000 });
  const steder = useQuery(stederQuery);
  const logg = useQuery({ ...turloggQuery(isoDato(plussDager(new Date(), -6)), idag), refetchInterval: 60_000 });
  const stedkart = useMemo<Stedkart>(() => (steder.data ? new Map(steder.data.map((s) => [s.id, s])) : INGEN_STEDER), [steder.data]);
  const [valgtId, setValgtId] = useState<string | null>(null);

  const aktive = (ruter.data ?? []).filter((r) => !r.archived);
  const mine = kanKjore ? aktive.filter((r) => sjaforIdag(r).user_id === megId) : [];
  const pagar = tur.data ?? null;
  // Er du ute, er det ruta du kjører som vises, også når den vanligvis er en annens.
  const vist = pagar ? (aktive.find((r) => r.id === pagar.route_id) ?? null) : (mine.find((r) => r.id === valgtId) ?? mine[0] ?? null);
  const andre = aktive.filter((r) => r !== vist && !mine.includes(r));

  const mittUtkall = (utkall.data ?? []).filter((u) => u.active && u.answers.some((a) => a.user_id === megId && !a.trip));
  const ubesvart = mittUtkall.some((u) => u.answers.some((a) => a.user_id === megId && a.answer === "venter"));
  const turer = (logg.data ?? []).filter((t) => t.ended_at);
  const kjort = vist && !pagar ? turer.find((t) => t.route_id === vist.id && Date.now() - new Date(t.ended_at!).getTime() < NYLIG_MS) : undefined;

  const sporringer = [tur, utkall, ruter, steder, logg];
  const feil = sporringer.find((q) => q.error)?.error;
  const klar = sporringer.every((q) => q.isFetched);
  const tittel = !klar
    ? "Hjem"
    : pagar
      ? turTittel(pagar)
      : ubesvart
        ? "Du er kalt ut"
        : !kanKjore
          ? "Rutene i dag"
          : mine.length > 1
            ? `Du har ${mine.length} ruter i dag`
            : !vist
              ? "Du har ingen rute i dag"
              : kjort
                ? `${vist.name} ble ferdig ${klokke(kjort.ended_at!)}`
                : `Du kjører ${vist.name} i dag`;

  return (
    <div className="flex flex-col gap-5">
      <div aria-live="polite">
        <PageHeader title={tittel} />
      </div>
      <ErrorText>{feil?.message}</ErrorText>
      {!klar ? (
        <Laster />
      ) : (
        <>
          {mittUtkall.map((u) => (
            <MittSvar key={u.id} u={u} megId={megId} visUtkall />
          ))}
          <Hurtiglenker />
          {!pagar && mine.length > 1 && (
            <Segmenter etikett="Rute" valg={mine.map((r) => ({ verdi: r.id, navn: r.name }))} verdi={vist!.id} onVelg={setValgtId} />
          )}
          {(pagar || vist) && <MinRute key={vist?.id ?? pagar?.id} rute={vist} tur={pagar} steder={stedkart} klar={steder.isSuccess} skalStartes={kanKjore && !pagar && !kjort} />}
          <div className="grid items-start gap-5 lg:grid-cols-2">
            {andre.length > 0 && (
              <Gruppe tittel={mine.length > 0 || pagar ? "De andre rutene" : "Hvem kjører"}>
                {andre.map((r) => (
                  <RuteRad key={r.id} rute={r} leder={false} />
                ))}
              </Gruppe>
            )}
            {turer.length > 0 && (
              <Gruppe tittel="Turene dine siste uke">
                {turer.slice(0, MAKS_TURER).map((t) => (
                  <MinTurRad key={t.id} tur={t} />
                ))}
              </Gruppe>
            )}
          </div>
          {ruter.isSuccess && aktive.length === 0 && !pagar && <Empty>Det er ikke laget noen ruter ennå.</Empty>}
          {children}
        </>
      )}
    </div>
  );
}

function turTittel(t: Tur): string {
  if (!t.route_name) return "Du er ute uten rute";
  const igjen = t.stops.filter((s) => s.status === "venter").length;
  return igjen > 0 ? `${antallSteder(igjen)} igjen på ${t.route_name}` : `Alle stedene på ${t.route_name} er kjørt`;
}

/** Ruta med kartet, og stedene i den rekkefølgen de kjøres. Under turen vises det som er gjort. */
function MinRute({ rute, tur, steder, klar, skalStartes }: { rute: Rute | null; tur: Tur | null; steder: Stedkart; klar: boolean; skalStartes: boolean }) {
  const [apent, setApent] = useState<string | null>(null);
  // Bare stedene på ruta: kartet ville ellers merket de andre som «uten rute».
  const paRuta = useMemo<Stedkart>(() => new Map([...steder].filter(([id]) => rute?.site_ids.includes(id))), [steder, rute]);
  const ruter = useMemo(() => (rute ? [rute] : []), [rute]);
  const velg = (id: string | null) => setApent((v) => (v === id ? null : id));
  const stopp = tur
    ? tur.stops.map((s) => ({ id: s.site_id, navn: s.name, adresse: s.address, tilstand: tilstand(s) }))
    : rute!.site_ids.flatMap((id) => {
        const s = steder.get(id);
        return s ? [{ id, navn: s.name, adresse: [arbeidMerke(s), s.address].filter(Boolean).join(" · "), tilstand: null }] : [];
      });
  return (
    <section aria-label={rute?.name ?? "Turen din"} className="space-y-3">
      <p className="tall text-muted">{(tur ? omTuren(tur) : omRuta(rute!)).filter(Boolean).join(" · ")}</p>
      {skalStartes && <p className="text-sm text-muted">Turen starter du i appen på telefonen.</p>}
      <div className={"grid items-start gap-5 " + (rute ? "lg:grid-cols-[minmax(0,1fr)_24rem]" : "")}>
        {rute && (
          <Ruteoversikt
            className="h-72 sm:h-96 lg:h-[32rem]"
            klar={klar}
            ruter={ruter}
            steder={paRuta}
            utenRute={INGEN}
            valgt={rute}
            visUten={false}
            tur={tur ?? undefined}
            pekt={null}
            onPek={() => {}}
            apentSted={apent}
            onRute={(_, sted) => sted && velg(sted)}
            onUten={() => {}}
          />
        )}
        {stopp.length > 0 && (
          <ol aria-label="Stedene i rekkefølge" className="divide-y divide-line overflow-y-auto rounded-card bg-surface lg:max-h-[32rem]">
            {stopp.map((s, i) => (
              <li key={s.id}>
                <button
                  type="button"
                  aria-pressed={apent === s.id}
                  onClick={() => velg(s.id)}
                  className={"flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left hover:bg-raised " + (apent === s.id ? "bg-raised" : "")}
                >
                  <span className={"tall grid size-7 shrink-0 place-items-center rounded-full text-sm font-semibold " + (s.tilstand?.kjort ? "bg-ok text-bg" : "bg-line")}>
                    {s.tilstand?.kjort ? <Ikon navn="sjekk" className="size-4" /> : i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{s.navn}</span>
                    {s.adresse && <span className="block truncate text-sm text-muted">{s.adresse}</span>}
                  </span>
                  {s.tilstand && <span className="tall shrink-0 text-sm text-muted">{s.tilstand.tekst}</span>}
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

function tilstand(s: Tur["stops"][number]): { kjort: boolean; tekst: string } | null {
  if (s.status === "venter") return null;
  if (s.status === "hoppet_over") return { kjort: false, tekst: s.skip_reason ? grunnNavn[s.skip_reason] : "Hoppet over" };
  const tid = s.left_at ?? s.arrived_at;
  return { kjort: true, tekst: s.colleague ? s.colleague.split(" ")[0] : tid ? klokke(tid) : "Kjørt" };
}

const omTuren = (t: Tur) => [t.activity && aktivitetNavn[t.activity], `startet ${klokke(t.started_at)}`];

function omRuta(r: Rute) {
  const e = r.estimate;
  const imorgen = r.nights.find((n) => n.date === isoDato(plussDager(new Date(), 1)))?.assignment;
  return [
    antallSteder(r.site_ids.length),
    e.sites_with_time > 0 && e.sites_with_time === e.sites_total && `ca. ${visMinutter(e.minutes)}`,
    sjaforIdag(r).equipment_name,
    imorgen && imorgen.user_id !== sjaforIdag(r).user_id && `${imorgen.user_name ?? "ingen"} kjører i morgen`,
  ];
}

function MinTurRad({ tur }: { tur: TurOppsummering }) {
  const dag = new Date(tur.started_at).toLocaleDateString("nb-NO", { weekday: "long", day: "numeric", month: "long" });
  return (
    <li>
      <Link to="/turlogg" search={{ id: tur.id }} className={radKlasse}>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold first-letter:uppercase">{dag}</span>
          <span className="block truncate text-sm text-muted">{tur.route_name ?? "Uten rute"}</span>
        </span>
        <span className="tall shrink-0 text-right text-sm text-muted">
          <span className="block">
            {klokke(tur.started_at)}–{klokke(tur.ended_at!)}
          </span>
          {tur.total > 0 && (
            <span className="block">
              {tur.visited} av {tur.total} steder
            </span>
          )}
        </span>
      </Link>
    </li>
  );
}
