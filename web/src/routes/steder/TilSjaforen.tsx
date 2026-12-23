// Det sjåføren trenger å vite om stedet: kummer, fartshumper, kanter og hvor snøen skal, merket i kartet, og
// portkoden. Hvert klikk lagres med en gang, så det finnes ingen «Lagre»-knapp for kartet.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Ikon } from "../../ikoner";
import { avgrensning, GeoJsonLag, Kart, useKart, useKartKlikk } from "../../kart/Kart";
import { stedLag } from "../../kart/lag";
import { PunktIkon, PunktPrikk, StedMerker } from "../../kart/StedMerker";
import { useRolle } from "../../lib/apper";
import { bekreft } from "../../lib/bekreft";
import { lagreSted, leggIListe } from "../../lib/drift";
import { lagrePortkode, lagrePunkt, portkoderQuery, punktTekst, punktType, punktTyper, slettPunkt, visSkjulte, type PunktInn, type PunktType, type StedPunkt } from "../../lib/stedsinfo";
import type { Sted } from "../../lib/typer";
import { appRoute } from "../../router";
import { ErrorText, SecondaryButton, TextArea, TextButton } from "../../ui";
import { stederSomGeoJson } from "./felles";

export function TilSjaforen({ sted }: { sted: Sted }) {
  const { me } = appRoute.useRouteContext();
  const { leder, kanKjore } = useRolle();
  // Sjåføren kan merke noe nytt, men bare rette det hen selv har lagt inn.
  const kanRette = (p: StedPunkt) => leder || (kanKjore && p.created_by === me.user.id);
  const qc = useQueryClient();
  const [verktoy, setVerktoy] = useState<PunktType | null>(null);
  const [valgt, setValgt] = useState<string | null>(null);
  const flate = useMemo(() => stederSomGeoJson([sted]), [sted]);
  const [omfang] = useState(() =>
    avgrensning([...flate.features.map((f) => f.geometry), ...sted.points.map((p) => ({ type: "Point" as const, coordinates: [p.lon, p.lat] }))]),
  );

  const settPunkter = (endre: (p: StedPunkt[]) => StedPunkt[]) =>
    qc.setQueryData<Sted[]>(["steder"], (l) => l?.map((s) => (s.id === sted.id ? { ...s, points: endre(s.points) } : s)));

  const lagre = useMutation({
    mutationFn: ({ id, body }: { id: string | null; body: PunktInn }) => lagrePunkt(sted.id, id, body),
    onSuccess: (p, { id }) => {
      settPunkter((l) => (id ? l.map((x) => (x.id === id ? p : x)) : [...l, p]));
      if (!id) setValgt(p.id);
    },
    // Går lagringen galt, skal kartet vise det som faktisk er lagret.
    onError: () => void qc.invalidateQueries({ queryKey: ["steder"] }),
  });
  const slett = useMutation({
    mutationFn: (p: StedPunkt) => slettPunkt(sted.id, p.id),
    onSuccess: (_, p) => {
      setValgt(null);
      settPunkter((l) => l.filter((x) => x.id !== p.id));
      // Punkter fra Vegvesenet skjules, og kan hentes fram igjen.
      if (p.nvdb_id) void qc.invalidateQueries({ queryKey: ["steder"] });
    },
  });
  const vis = useMutation({
    mutationFn: () => visSkjulte(sted.id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["steder"] }),
  });
  const valgtPunkt = sted.points.find((p) => p.id === valgt);
  const merket = sted.points.filter((p) => p.confirmed);
  const fraVegvesenet = sted.points.filter((p) => !p.confirmed);

  useEffect(() => {
    const tast = (e: KeyboardEvent) => e.key === "Escape" && (setVerktoy(null), setValgt(null));
    window.addEventListener("keydown", tast);
    return () => window.removeEventListener("keydown", tast);
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-wrap items-stretch gap-5">
      <div className="flex min-w-0 flex-[999_1_420px] flex-col gap-3 self-start sm:sticky sm:top-0">
        {kanKjore && <div className="flex flex-wrap items-center gap-1.5 rounded-card bg-surface p-2">
          {punktTyper.map((t) => (
            <button
              key={t.verdi}
              type="button"
              aria-pressed={verktoy === t.verdi}
              onClick={() => setVerktoy((v) => (v === t.verdi ? null : t.verdi))}
              className={"flex h-12 items-center gap-2 rounded-control px-3.5 font-medium " + (verktoy === t.verdi ? "bg-raised" : "hover:bg-raised")}
            >
              <PunktIkon kind={t.verdi} str={26} />
              {t.navn}
            </button>
          ))}
          <p className="w-full px-2 pb-1 text-[13px] leading-5 text-muted" aria-live="polite">
            {verktoy ? `${punktType(verktoy).hjelp} Det lagres med en gang.` : "Velg hva du vil merke, og klikk i kartet. Trykk på et merke for å se eller endre det, og dra det for å flytte det."}
          </p>
        </div>}
        <div className="relative flex h-[calc(100vh-17rem)] min-h-[400px] flex-col">
          <Kart className="flex-1" avgrens={omfang} markor={verktoy ? "crosshair" : undefined}>
            <GeoJsonLag id="stedet" data={flate} lag={stedLag("stedet")} />
            <Klikk onKlikk={verktoy ? (lon, lat) => lagre.mutate({ id: null, body: { kind: verktoy, lat, lon } }) : null} />
            <StedMerker
              punkter={sted.points}
              valgt={valgt}
              onVelg={setValgt}
              kanFlytte={kanRette}
              onFlytt={(p, lon, lat) => {
                settPunkter((l) => l.map((x) => (x.id === p.id ? { ...x, lon, lat } : x)));
                lagre.mutate({ id: p.id, body: { kind: p.kind, note: p.note, lat, lon } });
              }}
            />
            <VisValgt punkt={valgtPunkt} />
          </Kart>
          {valgtPunkt && !verktoy && (
            <PunktKort
              key={valgtPunkt.id}
              punkt={valgtPunkt}
              kanRette={kanRette(valgtPunkt)}
              opptatt={lagre.isPending || slett.isPending}
              onLagre={(note) => lagre.mutate({ id: valgtPunkt.id, body: { kind: valgtPunkt.kind, lat: valgtPunkt.lat, lon: valgtPunkt.lon, note } })}
              onSlett={async () => {
                if (valgtPunkt.nvdb_id || (await bekreft({ tekst: `Slette «${punktType(valgtPunkt.kind).navn}»?`, ja: "Slett" }))) slett.mutate(valgtPunkt);
              }}
              onLukk={() => setValgt(null)}
            />
          )}
        </div>
      </div>

      <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-4 self-start xl:max-w-md">
        {leder ? (
          <Notat key={`notat-${sted.id}`} sted={sted} />
        ) : (
          sted.note && (
            <section className="rounded-card bg-surface p-4">
              <h2 className="font-semibold">Notat</h2>
              <p className="mt-1 whitespace-pre-line">{sted.note}</p>
            </section>
          )
        )}
        {kanKjore && <Portkode key={sted.id} stedId={sted.id} kanEndre={leder} />}
        <section className="rounded-card bg-surface p-4">
          <h2 className="font-semibold">Merket i kartet</h2>
          <ErrorText>{lagre.error?.message ?? slett.error?.message}</ErrorText>
          {merket.length === 0 && <p className="mt-1 text-sm text-muted">Ingenting ennå. Sjåføren kan også merke fra appen, der bilen står.</p>}
          <ul className="mt-1">
            {merket.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  aria-pressed={valgt === p.id}
                  onClick={() => setValgt(p.id)}
                  className={"-mx-2 flex min-h-12 w-[calc(100%+1rem)] items-center gap-3 rounded-control px-2 text-left " + (valgt === p.id ? "bg-raised font-semibold" : "hover:bg-raised")}
                >
                  <PunktIkon kind={p.kind} />
                  <span className="min-w-0 flex-1 truncate">{punktTekst(p)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        <section className="rounded-card bg-surface p-4">
          <h2 className="font-semibold">Fra Vegvesenet</h2>
          <ErrorText>{vis.error?.message}</ErrorText>
          <p className="mt-1 text-sm text-muted">
            {fraVegvesenet.length > 0
              ? `Prikkene er registrert på veiene her, men ikke sett over. ${leder ? "Sjåføren ser dem også. Trykk på en prikk for å bekrefte eller skjule den. " : ""}Kummene er mest sluk, og noen kan mangle.`
              : "Fartshumper og kummer på veiene hentes av seg selv, i løpet av et par minutter etter at stedet er lagret. Det er ingen her nå som ikke er sett over."}
          </p>
          {fraVegvesenet.length > 0 && (
            <ul className="mt-2 space-y-1.5">
              {punktTyper.map((t) => {
                const n = fraVegvesenet.filter((p) => p.kind === t.verdi).length;
                return n === 0 ? null : (
                  <li key={t.verdi} className="tall flex items-center gap-3">
                    <PunktPrikk kind={t.verdi} />
                    {t.navn}: {n}
                  </li>
                );
              })}
            </ul>
          )}
          {leder && sted.hidden_points > 0 && (
            <div className="mt-1 flex items-center justify-between gap-3">
              <span className="text-sm text-muted">{sted.hidden_points} skjult</span>
              <TextButton onClick={() => vis.mutate()} disabled={vis.isPending}>
                Vis igjen
              </TextButton>
            </div>
          )}
          {sted.points.some((p) => p.nvdb_id) && (
            <p className="mt-2 text-[13px] leading-5 text-muted">
              Inneholder data under{" "}
              <a href="https://data.norge.no/nlod/no" target="_blank" rel="noreferrer" className="underline">
                Norsk lisens for offentlige data (NLOD)
              </a>{" "}
              tilgjengeliggjort av Statens vegvesen.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

/** Velges et punkt i listen, og det er utenfor kartutsnittet, flyttes kartet dit. */
function VisValgt({ punkt }: { punkt?: StedPunkt }) {
  const kart = useKart();
  useEffect(() => {
    if (kart && punkt && !kart.getBounds().contains([punkt.lon, punkt.lat])) kart.panTo([punkt.lon, punkt.lat]);
  }, [kart, punkt?.id]);
  return null;
}

/** Det valgte merket, oppå kartet: hva det er, hvem som la det inn, og forklaringen sjåføren får. */
function PunktKort({ punkt, kanRette, opptatt, onLagre, onSlett, onLukk }: { punkt: StedPunkt; kanRette: boolean; opptatt: boolean; onLagre: (note: string) => void; onSlett: () => void; onLukk: () => void }) {
  const [tekst, setTekst] = useState(punkt.note ?? "");
  const type = punktType(punkt.kind);
  const endret = tekst.trim() !== (punkt.note ?? "");
  return (
    <section aria-label={type.navn} className="absolute inset-x-3 bottom-3 z-10 rounded-card border border-line bg-bg p-3 sm:left-auto sm:right-3 sm:top-3 sm:bottom-auto sm:w-80">
      <div className="flex items-center gap-3">
        <PunktIkon kind={punkt.kind} str={32} />
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold">{type.navn}</h3>
          <p className="text-sm text-muted">
            {punkt.nvdb_id ? (punkt.confirmed ? "Fra Vegvesenet, bekreftet" : "Fra Vegvesenet, ikke bekreftet") : punkt.created_by_name ? `Lagt til av ${punkt.created_by_name}` : ""}
          </p>
        </div>
        <button type="button" aria-label="Lukk" onClick={onLukk} className="grid size-12 place-items-center rounded-control text-muted hover:bg-raised">
          <Ikon navn="fjern" />
        </button>
      </div>
      {!kanRette && punkt.note && <p className="mt-2">{punkt.note}</p>}
      {kanRette && <><input
        aria-label={`Forklaring til ${type.navn}`}
        value={tekst}
        maxLength={200}
        placeholder={punkt.kind === "snoplass" ? "F.eks. bak boden, ikke mot gjerdet" : "Forklaring (valgfritt)"}
        onChange={(e) => setTekst(e.target.value)}
        // Et punkt fra Vegvesenet bekreftes med knappen, ikke ved at noen skriver i feltet.
        onBlur={() => endret && punkt.confirmed && onLagre(tekst)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (punkt.confirmed) e.currentTarget.blur();
          else onLagre(tekst);
        }}
        className="mt-2 h-12 w-full rounded-control border border-line bg-bg px-4 outline-none placeholder:text-muted focus:border-text"
      />
      <div className="mt-2 flex items-center justify-between gap-2">
        <TextButton onClick={onSlett} disabled={opptatt}>
          {punkt.nvdb_id ? "Skjul" : "Slett"}
        </TextButton>
        {!punkt.confirmed && (
          <SecondaryButton onClick={() => onLagre(tekst)} disabled={opptatt}>
            Stemmer
          </SecondaryButton>
        )}
      </div></>}
    </section>
  );
}

/** Notatet lagres når man går ut av feltet. */
function Notat({ sted }: { sted: Sted }) {
  const qc = useQueryClient();
  const [tekst, setTekst] = useState(sted.note ?? "");
  const lagre = useMutation({
    meta: { melding: "Notatet er lagret" },
    mutationFn: (note: string) =>
      lagreSted(sted.id, {
        name: sted.name,
        kind: sted.kind,
        address: sted.address,
        contact_name: sted.contact_name,
        contact_phone: sted.contact_phone,
        customer_id: sted.customer_id,
        radius_m: sted.radius_m,
        note: note || null,
        plan_minutes: sted.plan_minutes,
        geometry: sted.geometry,
        lat: sted.lat,
        lon: sted.lon,
        archived: sted.archived,
      }),
    onSuccess: (s) => leggIListe(qc, "steder", s),
  });
  return (
    <section className="rounded-card bg-surface p-4">
      <TextArea
        label="Notat"
        value={tekst}
        placeholder="F.eks. start ved inngangen, og hold rampen fri"
        onChange={(e) => setTekst(e.target.value)}
        onBlur={() => tekst.trim() !== (sted.note ?? "") && lagre.mutate(tekst.trim())}
      />
      <ErrorText>{lagre.error?.message}</ErrorText>
    </section>
  );
}

/** Koden er skjult til man ber om den, så den ikke står på skjermen når noen ser over skulderen. */
function Portkode({ stedId, kanEndre }: { stedId: string; kanEndre: boolean }) {
  const qc = useQueryClient();
  const koder = useQuery(portkoderQuery);
  const lagret = koder.data?.find((k) => k.site_id === stedId)?.code ?? "";
  const [vis, setVis] = useState(false);
  const [ny, setNy] = useState<string | null>(null);
  const lagre = useMutation({
    meta: { melding: "Portkoden er lagret" },
    mutationFn: (kode: string) => lagrePortkode(stedId, kode),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["portkoder"] });
      setNy(null);
    },
  });

  return (
    <section className="rounded-card bg-surface p-4">
      <h2 className="font-semibold">Portkode</h2>
      <p className="mt-1 text-sm text-muted">Vises bare for ledere og dem som kjører. Den er ikke med på kundesiden, i rapporter eller i eksport.</p>
      <ErrorText>{koder.error?.message ?? lagre.error?.message}</ErrorText>
      {ny !== null ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            aria-label="Portkode"
            value={ny}
            autoFocus
            autoComplete="off"
            maxLength={100}
            onChange={(e) => setNy(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              lagre.mutate(ny);
            }}
            className="tall h-12 min-w-0 flex-1 rounded-control border border-line bg-bg px-4 outline-none focus:border-text"
          />
          <SecondaryButton onClick={() => lagre.mutate(ny)} disabled={lagre.isPending}>
            Lagre
          </SecondaryButton>
          <TextButton onClick={() => setNy(null)}>Avbryt</TextButton>
        </div>
      ) : lagret ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="tall min-w-0 flex-1 text-lg font-semibold break-all">{vis ? lagret : "••••"}</span>
          <TextButton onClick={() => setVis((v) => !v)}>{vis ? "Skjul" : "Vis"}</TextButton>
          {kanEndre && <TextButton onClick={() => setNy(lagret)}>Endre</TextButton>}
        </div>
      ) : (
        koder.isSuccess &&
        (kanEndre ? (
          <SecondaryButton className="mt-3" onClick={() => setNy("")}>
            <Ikon navn="pluss" />
            Legg til kode
          </SecondaryButton>
        ) : (
          <p className="mt-2">Ingen kode er lagt inn.</p>
        ))
      )}
    </section>
  );
}

function Klikk({ onKlikk }: { onKlikk: ((lon: number, lat: number) => void) | null }) {
  useKartKlikk((e) => onKlikk?.(e.lngLat.lng, e.lngLat.lat));
  return null;
}
