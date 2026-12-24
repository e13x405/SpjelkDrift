// Én rute ved siden av kartet: hvem som kjører, og stedene i rekkefølge. Et sted kan flyttes til en annen rute herfra.
import { Link } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { Ikon } from "../../ikoner";
import { bekreft } from "../../lib/bekreft";
import { visMeter } from "../../lib/geo";
import { avstandTil, naermesteRuter, stedPunkt, type Stedkart } from "../../lib/rute";
import { arbeidMerke, sistTekst, visMinutter } from "../../lib/tekst";
import type { LiveTur, Rute, Sted } from "../../lib/typer";
import { ErrorText, hovedKnappKlasse, SecondaryButton, TextButton } from "../../ui";
import { Velger } from "../../Velger";
import { useFlyttSted, useLeggPaRute } from "../kunder/leggPaRute";
import { HvemKjorer } from "./HvemKjorer";
import { Framdrift } from "./RuteListe";
import { useSlettRute } from "./slettRute";

/** Så nær må et sted uten rute ligge for at vi foreslår det her. */
const NAER_M = 1000;
const veiNavn: Record<string, string> = { jobb: "Vei", transport: "Transport", omrade: "Område" };

export const Tilbake = ({ onClick }: { onClick: () => void }) => (
  <TextButton className="-ml-3" onClick={onClick}>
    <Ikon navn="forrige" />
    Alle ruter
  </TextButton>
);

export function RuteDetalj({
  rute: r,
  ruter,
  steder,
  utenRute,
  tur,
  sist,
  leder,
  apentSted,
  onSted,
  tilbake,
}: {
  rute: Rute;
  ruter: Rute[];
  steder: Stedkart;
  utenRute: Sted[];
  tur?: LiveTur;
  sist?: string;
  leder: boolean;
  apentSted: string | null;
  onSted: (id: string | null) => void;
  tilbake: () => void;
}) {
  const e = r.estimate;
  const om = [
    `${r.site_ids.length} ${r.site_ids.length === 1 ? "sted" : "steder"}`,
    e.sites_with_time > 0 && e.sites_with_time === e.sites_total && `ca. ${visMinutter(e.minutes)}`,
  ].filter(Boolean);
  // Skal noen steder bare ha det ene, er ruta ulik fra tur til tur.
  const med = (a: "broyting" | "stroing") => r.site_ids.filter((id) => ["begge", a].includes(steder.get(id)?.effective_work ?? "begge")).length;
  const [broytes, stros] = [med("broyting"), med("stroing")];
  const ulik = broytes < r.site_ids.length || stros < r.site_ids.length;
  const kjort = new Map((tur?.stops ?? []).map((s) => [s.site_id, s]));
  const naer = leder
    ? utenRute
        .flatMap((s) => {
          const p = stedPunkt(s);
          const meter = p && avstandTil(r, p, steder);
          return p && meter != null && meter <= NAER_M && naermesteRuter(ruter, p, steder)[0].rute.id === r.id ? [{ s, meter }] : [];
        })
        .sort((a, b) => a.meter - b.meter)
        .slice(0, 3)
    : [];

  return (
    <div className="space-y-5">
      <div>
        <Tilbake onClick={tilbake} />
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight break-words">{r.name}</h1>
            <p className="tall text-muted">{om.join(" · ")}</p>
            {ulik && (
              <p className="tall text-sm text-muted">
                {broytes} brøytes · {stros} strøs
              </p>
            )}
            {sist && !tur && (
              <Link to="/turlogg" search={{ rute: r.id }} className="tall text-sm text-link hover:underline">
                Sist kjørt {sistTekst(sist)}
              </Link>
            )}
          </div>
          {leder && (
            <div className="flex shrink-0 flex-col items-stretch">
              <Link to="/ruter/$id" params={{ id: r.id }} className={hovedKnappKlasse}>
                Endre ruta
              </Link>
              <Link to="/ruter/$id/tegn" params={{ id: r.id }} className="grid min-h-12 place-items-center px-2 text-sm font-medium text-link hover:underline">
                Prøv ny rutetegner
              </Link>
            </div>
          )}
        </div>
      </div>

      {tur && (
        <Link to="/turlogg" search={{ id: tur.trip_id }} className="block rounded-card bg-surface px-4 py-3 hover:bg-raised">
          <span className="flex justify-between gap-3">
            <span className="truncate font-semibold">{tur.user_name} kjører nå</span>
            {tur.total > 0 && (
              <span className="tall shrink-0 text-muted">
                {tur.done + tur.skipped} av {tur.total}
              </span>
            )}
          </span>
          {tur.total > 0 && <Framdrift tur={tur} />}
        </Link>
      )}

      <HvemKjorer rute={r} ruter={ruter} leder={leder} />

      {r.steps.length === 0 ? (
        <p className="px-4 text-muted">Ingen steder på ruta ennå.</p>
      ) : (
        <ol aria-label="Stedene i rekkefølge" className="divide-y divide-line rounded-card bg-surface">
          {r.steps.map((st) => {
            if (st.kind === "vei") {
              const v = r.roads[st.index];
              return (
                <li key={v.id} className="flex min-h-12 items-center gap-3 px-4 py-2">
                  <span aria-hidden className="grid size-7 shrink-0 place-items-center">
                    <span className={"w-5 " + (v.kind === "transport" ? "border-t-2 border-dashed border-muted" : "h-1 rounded-full bg-ok")} />
                  </span>
                  <span className="truncate">{v.name || veiNavn[v.kind]}</span>
                </li>
              );
            }
            const s = steder.get(r.site_ids[st.index]);
            return s ? (
              <StedRad
                key={s.id}
                sted={s}
                nummer={st.index + 1}
                stopp={kjort.get(s.id)}
                rute={r}
                ruter={ruter}
                steder={steder}
                leder={leder}
                apen={apentSted === s.id}
                onVelg={() => onSted(s.id)}
              />
            ) : null;
          })}
        </ol>
      )}

      {naer.length > 0 && (
        <section className="space-y-2">
          <h2 className="px-4 text-sm font-semibold text-muted">I nærheten, ikke på noen rute</h2>
          <ul className="divide-y divide-line rounded-card bg-surface">
            {naer.map(({ s, meter }) => (
              <NaerRad key={s.id} sted={s} meter={meter} ruteId={r.id} />
            ))}
          </ul>
        </section>
      )}

      {leder && <Slett rute={r} tur={tur} ferdig={tilbake} />}
    </div>
  );
}

function Slett({ rute: r, tur, ferdig }: { rute: Rute; tur?: LiveTur; ferdig: () => void }) {
  const slett = useSlettRute();
  if (tur) return <p className="px-4 text-sm text-muted">Ruta kan slettes når {tur.user_name} er ferdig med turen.</p>;
  const sjafor = (r.assignment_for_date ?? r.assignment).user_name;
  const n = r.site_ids.length;
  const detalj = [
    n > 0 && (n === 1 ? "Stedet beholdes og kan legges på en annen rute." : `De ${n} stedene beholdes og kan legges på en annen rute.`),
    sjafor && `${sjafor} ser den ikke lenger i appen.`,
    "Kjørte turer og rapporter blir stående. Du kan hente ruta tilbake nederst på Ruter-siden.",
  ];
  return (
    <div className="space-y-2">
      <TextButton
        className="text-crit!"
        disabled={slett.isPending}
        onClick={async () => {
          if (await bekreft({ tekst: `Slette ${r.name}?`, detalj: detalj.filter(Boolean).join(" "), ja: "Slett ruta" })) slett.mutate(r, { onSuccess: ferdig });
        }}
      >
        Slett ruta
      </TextButton>
      <ErrorText>{slett.error?.message}</ErrorText>
    </div>
  );
}

function NaerRad({ sted, meter, ruteId }: { sted: Sted; meter: number; ruteId: string }) {
  const legg = useLeggPaRute();
  return (
    <li className="px-4 py-2.5">
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{sted.name}</span>
          <span className="tall block text-sm text-muted">{visMeter(Math.round(meter))} unna</span>
        </span>
        <SecondaryButton aria-label={`Legg ${sted.name} på ruta`} disabled={legg.isPending} onClick={() => legg.mutate({ ruteId, stedId: sted.id })}>
          Legg til
        </SecondaryButton>
      </div>
      <ErrorText>{legg.error?.message}</ErrorText>
    </li>
  );
}

function StedRad({
  sted: s,
  nummer,
  stopp,
  rute,
  ruter,
  steder,
  leder,
  apen,
  onVelg,
}: {
  sted: Sted;
  nummer: number;
  stopp?: LiveTur["stops"][number];
  rute: Rute;
  ruter: Rute[];
  steder: Stedkart;
  leder: boolean;
  apen: boolean;
  onVelg: () => void;
}) {
  const flytt = useFlyttSted();
  const rad = useRef<HTMLLIElement>(null);
  // Åpnes stedet fra kartet, kan raden være utenfor skjermen.
  useEffect(() => {
    if (apen) rad.current?.scrollIntoView({ block: "nearest" });
  }, [apen]);
  const ferdig = stopp && !stopp.here && (stopp.status === "ferdig" || stopp.status === "besokt");
  const min = s.plan_minutes ?? s.typical_minutes;
  const valg = apen
    ? naermesteRuter(
        ruter.filter((r) => r.id !== rute.id),
        stedPunkt(s),
        steder,
      ).map(({ rute: r, meter }) => ({ id: r.id, navn: r.name, detalj: meter == null ? undefined : `${visMeter(Math.round(meter))} unna` }))
    : [];
  return (
    <li ref={rad} className={"first:rounded-t-card last:rounded-b-card hover:bg-raised " + (apen ? "bg-raised" : "")}>
      <button type="button" aria-expanded={apen} onClick={onVelg} className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left">
        <span className={"tall grid size-7 shrink-0 place-items-center rounded-full text-sm font-semibold " + (ferdig ? "bg-ok text-bg" : "bg-line")}>
          {ferdig ? <Ikon navn="sjekk" className="size-4" /> : nummer}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{s.name}</span>
          {(s.customer_name || arbeidMerke(s)) && <span className="block truncate text-sm text-muted">{[arbeidMerke(s), s.customer_name].filter(Boolean).join(" · ")}</span>}
        </span>
        <span className="tall shrink-0 text-sm text-muted">{stopp?.here ? "Er her nå" : ferdig ? <span className="sr-only">Kjørt</span> : min ? visMinutter(min) : ""}</span>
      </button>
      {apen && (
        <div className="space-y-1 px-4 pb-3">
          {leder && valg.length > 0 && (
            <Velger etikett="Flytt til en annen rute" plassholder="Velg rute" valg={valg} verdi="" onVelg={(til) => til && flytt.mutate({ stedId: s.id, fra: rute.id, til })} />
          )}
          <div className="-mx-3 flex flex-wrap">
            <Link to="/steder/$id" params={{ id: s.id }} className="inline-flex min-h-12 items-center rounded-control px-3 font-medium text-link hover:underline">
              Åpne stedet
            </Link>
            {leder && (
              <TextButton disabled={flytt.isPending} onClick={() => flytt.mutate({ stedId: s.id, fra: rute.id, til: null })}>
                Ta ut av ruta
              </TextButton>
            )}
          </div>
          <ErrorText>{flytt.error?.message}</ErrorText>
        </div>
      )}
    </li>
  );
}
