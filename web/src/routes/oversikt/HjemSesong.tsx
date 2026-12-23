// Hjem for bedrifter som bare har Sesong. Siden følger det som skjer, uten at den lastes på nytt:
// - Er noen kalt ut, står rutene med svarene øverst til alle er ute.
// - Er noen ute, er den som Live: hvordan går det, kartet og sjåførene.
// - Er ingen ute, handler den om å være klar til neste snøfall: det som bør ordnes, hvem som kjører, og siste brøyting.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { aFakturereQuery, maSvares, snofallQuery, visDager } from "../../lib/afakturere";
import { liveQuery, ruterDatoQuery, turloggQuery } from "../../lib/drift";
import { useHjemKort, type HjemKort } from "../../lib/hjem";
import { erGlemt, overskrift, sorterTurer, visMinutter } from "../../lib/live";
import { klokke, visBelop } from "../../lib/tekst";
import { isoDato, plussDager } from "../../lib/timer";
import type { TurOppsummering } from "../../lib/typer";
import { utkallMangler, utkallOverskrift, utkallRader } from "@spjelkdrift/api";
import { utkallQuery } from "../../lib/utkall";
import { ErrorText, hovedKnappKlasse, Laster, PageHeader, TextButton } from "../../ui";
import { Hurtiglenker } from "./Hurtiglenker";
import { KomIGang } from "./KomIGang";
import { LiveInnhold, Oppdatert } from "./Live";
import { Tavle } from "../utkall/Tavle";
import { FerdigRad, Gruppe, radKlasse } from "./LiveListe";
import { OppgaveListe, useOppgaver } from "./Oppgaver";
import { RuteRad } from "./RuteRad";
import { TilpassHjem } from "./TilpassHjem";

// Det som kan slås av. «Bør ordnes» kan ikke det, for da ville siden si at alt er klart når det ikke er det.
const DELER: HjemKort[] = [
  { id: "kjorer", navn: "Hvem kjører", app: "felles", storrelse: "stor" },
  { id: "siste-broyting", navn: "Siste brøyting", app: "felles", storrelse: "stor" },
  { id: "uten-rute", navn: "Si fra om steder uten rute og kunder uten avtale", app: "felles", storrelse: "stor", leder: true },
];
/** Turer som slutter så nær hverandre, er samme brøyting. */
const SAMME_VAKT_MS = 12 * 3600_000;

export function HjemSesong({ orgId, brukerId, leder }: { orgId: string; brukerId: string; leder: boolean }) {
  const qc = useQueryClient();
  const live = useQuery(liveQuery);
  const idag = isoDato(new Date());
  const ruter = useQuery({ ...ruterDatoQuery(idag), refetchInterval: 60_000 });
  const logg = useQuery({ ...turloggQuery(isoDato(plussDager(new Date(), -6)), idag), refetchInterval: 60_000 });
  const deler = useHjemKort(brukerId, orgId, useMemo(() => DELER.filter((d) => leder || !d.leder), [leder]));
  const [tilpass, setTilpass] = useState(false);

  const ute = useMemo(() => sorterTurer((live.data ?? []).filter((t) => !erGlemt(t))), [live.data]);
  const glemte = useMemo(() => (live.data ?? []).filter(erGlemt), [live.data]);
  const utkall = useQuery({ ...utkallQuery(isoDato(plussDager(new Date(), -1))), enabled: leder });
  // Utkall som pågår, med det som ennå ikke er ute på veien. Når alle kjører, er det kartet som teller.
  const pagar = (utkall.data ?? []).filter((u) => u.active).map((u) => ({ u, rader: utkallRader(u) })).filter((x) => x.rader.some((r) => r.tilstand !== "ute" && r.tilstand !== "ferdig"));
  const o = useOppgaver({ glemte, turer: logg.data ?? [], visMangler: !deler.skjult("uten-rute"), pa: leder });

  // Når noen starter eller avslutter, er turloggen ny også.
  const antall = live.data?.length;
  const forrige = useRef(antall);
  useEffect(() => {
    if (forrige.current !== undefined && forrige.current !== antall) void qc.invalidateQueries({ queryKey: ["turlogg"] });
    forrige.current = antall;
  }, [antall, qc]);

  const aktive = (ruter.data ?? []).filter((r) => !r.archived);
  // Rutene i et utkall står i tavla med sjåføren sin.
  const iUtkall = pagar.flatMap((x) => x.u.routes.map((r) => r.route_id));
  const kjorer = aktive.filter((r) => !iUtkall.includes(r.id));
  const broytes = ute.length > 0;
  const klar = live.isFetched && ruter.isFetched && logg.isFetched && (!leder || utkall.isFetched) && (broytes || !leder || o.klar);
  const ordnes = leder && o.antall > 0;
  const ny = ruter.isSuccess && aktive.length === 0;
  const tittel = !klar
    ? "Hjem"
    : live.isError
      ? "Får ikke kontakt med serveren"
      : broytes
        ? (utkallMangler(pagar.flatMap((x) => x.rader)) ?? overskrift(ute))
        : pagar.length > 0
          ? utkallOverskrift(pagar.flatMap((x) => x.rader))
        : !leder
          ? "Ingen er ute nå"
          : ny
            ? "Lag den første ruta"
            : o.antall === 0
              ? "Alt er klart til neste snøfall"
              : `${o.antall} ting bør ordnes`;

  return (
    <div className={"flex flex-col gap-5 " + (broytes ? "h-full" : "")}>
      <div aria-live="polite">
        <PageHeader title={tittel} over={broytes && <Oppdatert tid={live.dataUpdatedAt} />}>
          {leder &&
            (ny ? (
              <Link to="/ruter/$id" params={{ id: "ny" }} className={hovedKnappKlasse}>
                Ny rute
              </Link>
            ) : pagar.length > 0 ? (
              <Link to="/utkall" search={{ nytt: true } as never} className="inline-flex h-14 items-center rounded-control border border-line bg-bg px-6 font-medium hover:bg-raised">
                Kall ut flere
              </Link>
            ) : (
              <Link to="/utkall" className={hovedKnappKlasse}>
                Kall ut sjåfører
              </Link>
            ))}
        </PageHeader>
      </div>
      <ErrorText>{live.error?.message ?? ruter.error?.message ?? logg.error?.message}</ErrorText>
      {!klar ? (
        <Laster />
      ) : broytes ? (
        <LiveInnhold
          turer={ute}
          leder={leder}
          iUtkall={iUtkall}
          forst={
            leder && (
              <>
                {pagar.map((x) => (
                  <Tavle key={x.u.id} u={x.u} bareVenter />
                ))}
                <OppgaveListe o={o} bareHaster />
              </>
            )
          }
        />
      ) : (
        <>
          {pagar.map((x) => (
            <Tavle key={x.u.id} u={x.u} />
          ))}
          <Hurtiglenker />
          {ny && leder && <KomIGang orgId={orgId} />}
          <div className={"grid items-start gap-5 " + (ordnes ? "lg:grid-cols-[minmax(0,1fr)_24rem] 2xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]" : "")}>
            {ordnes && <OppgaveListe o={o} />}
            {/* Ved siden av «Bør ordnes» står de under hverandre, og på stor skjerm i hver sin kolonne. */}
            <div className={"grid min-w-0 items-start gap-5 " + (ordnes ? "2xl:contents" : "lg:grid-cols-2")}>
              {!deler.skjult("kjorer") && kjorer.length > 0 && (
                <Gruppe tittel="Hvem kjører">
                  {kjorer.map((r) => (
                    <RuteRad key={r.id} rute={r} leder={leder} />
                  ))}
                </Gruppe>
              )}
              {!deler.skjult("siste-broyting") && logg.isSuccess && <SisteBroyting turer={logg.data} leder={leder} />}
            </div>
          </div>
          {!ny && leder && <KomIGang orgId={orgId} />}
          {tilpass ? (
            <TilpassHjem alle={deler.alle} skjult={deler.skjult} vis={deler.vis} tilbakestill={deler.tilbakestill} lukk={() => setTilpass(false)} />
          ) : (
            <TextButton className="self-start text-sm" onClick={() => setTilpass(true)}>
              Tilpass Hjem
            </TextButton>
          )}
        </>
      )}
    </div>
  );
}

function SisteBroyting({ turer, leder }: { turer: TurOppsummering[]; leder: boolean }) {
  const ferdige = turer.filter((t) => t.ended_at).sort((a, b) => b.ended_at!.localeCompare(a.ended_at!));
  if (ferdige.length === 0) return null;
  const sist = new Date(ferdige[0].ended_at!).getTime();
  const vakt = ferdige.filter((t) => sist - new Date(t.ended_at!).getTime() < SAMME_VAKT_MS);
  const start = vakt.reduce((m, t) => (t.started_at < m ? t.started_at : m), vakt[0].started_at);
  const steder = vakt.reduce((s, t) => s + t.visited, 0);
  const minutter = vakt.reduce((s, t) => s + (new Date(t.ended_at!).getTime() - new Date(t.started_at).getTime()) / 60_000, 0);
  const naar = new Date(start).toLocaleDateString("nb-NO", { weekday: "long", day: "numeric", month: "long" });
  return (
    <Gruppe tittel={`Siste brøyting, ${naar}`}>
      <li className="tall px-4 py-3">
        <span className="font-semibold">
          {steder} {steder === 1 ? "sted" : "steder"} kjørt
        </span>
        <span className="block text-sm text-muted">
          {klokke(start)}–{klokke(ferdige[0].ended_at!)} · {visMinutter(minutter)} til sammen
        </span>
      </li>
      {leder && <AFakturereRad />}
      {vakt.map((t) => (
        <FerdigRad key={t.id} tur={t} />
      ))}
    </Gruppe>
  );
}

/** Hva det siste snøfallet gir, og om noe mangler før summen stemmer. */
function AFakturereRad() {
  const siste = useQuery(snofallQuery).data?.[0];
  const { data } = useQuery({ ...aFakturereQuery(siste?.from ?? "", siste?.to ?? ""), enabled: !!siste });
  if (!siste || !data) return null;
  const mangler = data.without_customer.length + data.customers.filter((k) => k.issues.some(maSvares)).length;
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
