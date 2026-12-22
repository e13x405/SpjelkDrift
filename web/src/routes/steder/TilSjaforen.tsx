// Det sjåføren trenger å vite om stedet: kummer, fartshumper, kanter og hvor snøen skal, merket i kartet, og
// portkoden. Hvert klikk lagres med en gang, så det finnes ingen «Lagre»-knapp for kartet.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Ikon } from "../../ikoner";
import { avgrensning, GeoJsonLag, Kart, useKartKlikk } from "../../kart/Kart";
import { stedLag } from "../../kart/lag";
import { Markor } from "../../kart/Markor";
import { bekreft } from "../../lib/bekreft";
import { lagrePortkode, lagrePunkt, portkoderQuery, punktforslagQuery, punktType, punktTyper, slettPunkt, type PunktForslag, type PunktInn, type PunktType, type StedPunkt } from "../../lib/stedsinfo";
import type { Sted } from "../../lib/typer";
import { ErrorText, SecondaryButton, TextButton } from "../../ui";
import { stederSomGeoJson } from "./felles";

const farge = (k: PunktType) => (k === "snoplass" ? "border-link bg-accent-bg text-link" : "border-warn bg-warn-bg text-warn");

export function TilSjaforen({ sted }: { sted: Sted }) {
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
    meta: { melding: "Punktet er slettet" },
    mutationFn: (id: string) => slettPunkt(sted.id, id),
    onSuccess: (_, id) => settPunkter((l) => l.filter((x) => x.id !== id)),
  });

  const hentet = useQuery(punktforslagQuery(sted.id));
  // Det som alt er tatt med, står ikke lenger som forslag. Slettes punktet, kommer forslaget tilbake.
  const forslag = (hentet.data?.points ?? []).filter((f) => !sted.points.some((p) => p.nvdb_id === f.nvdb_id));
  const godta = useMutation({
    mutationFn: async (liste: PunktForslag[]) => {
      for (const f of liste) {
        const p = await lagrePunkt(sted.id, null, { kind: f.kind, lat: f.lat, lon: f.lon, nvdb_id: f.nvdb_id });
        settPunkter((l) => (l.some((x) => x.id === p.id) ? l : [...l, p]));
      }
    },
    onError: () => void qc.invalidateQueries({ queryKey: ["steder"] }),
  });

  useEffect(() => {
    const tast = (e: KeyboardEvent) => e.key === "Escape" && setVerktoy(null);
    window.addEventListener("keydown", tast);
    return () => window.removeEventListener("keydown", tast);
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-wrap items-stretch gap-5">
      <div className="flex min-w-0 flex-[999_1_420px] flex-col gap-3 self-start sm:sticky sm:top-0">
        <div className="flex flex-wrap items-center gap-1.5 rounded-card bg-surface p-2">
          {punktTyper.map((t) => (
            <button
              key={t.verdi}
              type="button"
              aria-pressed={verktoy === t.verdi}
              onClick={() => setVerktoy((v) => (v === t.verdi ? null : t.verdi))}
              className={"flex h-12 items-center gap-2 rounded-control px-3.5 font-medium " + (verktoy === t.verdi ? "bg-raised" : "hover:bg-raised")}
            >
              <Ikon navn={t.ikon} className={verktoy === t.verdi ? "text-link" : "text-muted"} />
              {t.navn}
            </button>
          ))}
          <p className="w-full px-2 pb-1 text-[13px] leading-5 text-muted" aria-live="polite">
            {verktoy ? `${punktType(verktoy).hjelp} Det lagres med en gang.` : "Velg hva du vil merke, og klikk i kartet. Dra et punkt for å flytte det."}
          </p>
        </div>
        <div className="flex h-[calc(100vh-17rem)] min-h-[400px] flex-col">
          <Kart className="flex-1" avgrens={omfang} markor={verktoy ? "crosshair" : undefined}>
            <GeoJsonLag id="stedet" data={flate} lag={stedLag("stedet")} />
            <Klikk onKlikk={verktoy ? (lon, lat) => lagre.mutate({ id: null, body: { kind: verktoy, lat, lon } }) : null} />
            {sted.points.map((p) => (
              <Markor
                key={p.id}
                lon={p.lon}
                lat={p.lat}
                onKlikk={() => setValgt(p.id)}
                onFlytt={(lon, lat) => {
                  settPunkter((l) => l.map((x) => (x.id === p.id ? { ...x, lon, lat } : x)));
                  lagre.mutate({ id: p.id, body: { kind: p.kind, note: p.note, lat, lon } });
                }}
              >
                <span className="grid size-12 place-items-center" title={[punktType(p.kind).navn, p.note].filter(Boolean).join(": ")}>
                  <span className={"grid place-items-center rounded-control border-2 " + farge(p.kind) + (valgt === p.id ? " size-11" : " size-9")}>
                    <Ikon navn={punktType(p.kind).ikon} />
                  </span>
                </span>
              </Markor>
            ))}
            {forslag.map((f) => (
              <Markor key={f.nvdb_id} lon={f.lon} lat={f.lat} onKlikk={() => !godta.isPending && godta.mutate([f])}>
                <span className="grid size-12 place-items-center" title={`Ta med: ${[punktType(f.kind).navn, f.detail].filter(Boolean).join(", ")}`}>
                  <span className="grid size-8 place-items-center rounded-control border-2 border-dashed border-text bg-bg text-text">
                    <Ikon navn={punktType(f.kind).ikon} />
                  </span>
                </span>
              </Markor>
            ))}
          </Kart>
        </div>
      </div>

      <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-4 self-start xl:max-w-md">
        <Portkode key={sted.id} stedId={sted.id} />
        <section className="rounded-card bg-surface p-4">
          <h2 className="font-semibold">Forslag fra Vegvesenet</h2>
          <ErrorText>{hentet.error?.message ?? godta.error?.message}</ErrorText>
          {!hentet.data ? (
            <>
              <p className="mt-1 text-sm text-muted">Hent fartshumper og kummer som er registrert på veiene ved stedet.</p>
              <SecondaryButton className="mt-3" onClick={() => void hentet.refetch()} disabled={hentet.isFetching}>
                {hentet.isFetching ? "Henter …" : "Hent forslag"}
              </SecondaryButton>
            </>
          ) : forslag.length === 0 ? (
            <p className="mt-1 text-sm text-muted">{hentet.data.points.length > 0 ? "Alle forslagene er tatt med." : "Fant ingen nye fartshumper eller kummer her."}</p>
          ) : (
            <>
              <p className="mt-1 text-sm text-muted">Klikk på de stiplede punktene i kartet for å ta dem med. Kummene er mest sluk, og noen kan mangle.</p>
              <ul className="mt-1">
                {punktTyper.map((t) => {
                  const liste = forslag.filter((f) => f.kind === t.verdi);
                  if (liste.length === 0) return null;
                  return (
                    <li key={t.verdi} className="flex items-center gap-3">
                      <Ikon navn={t.ikon} className="text-muted" />
                      <span className="tall flex-1">
                        {t.navn}: {liste.length}
                      </span>
                      <TextButton onClick={() => godta.mutate(liste)} disabled={godta.isPending}>
                        Ta med alle
                      </TextButton>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {hentet.data?.truncated && <p className="mt-1 text-sm text-warn">Stedet er stort, så ikke alle forslagene ble hentet.</p>}
          {(hentet.data || sted.points.some((p) => p.nvdb_id)) && (
            <p className="mt-2 text-[13px] leading-5 text-muted">
              Inneholder data under{" "}
              <a href="https://data.norge.no/nlod/no" target="_blank" rel="noreferrer" className="underline">
                Norsk lisens for offentlige data (NLOD)
              </a>{" "}
              tilgjengeliggjort av Statens vegvesen.
            </p>
          )}
        </section>
        <section className="rounded-card bg-surface p-4">
          <h2 className="font-semibold">Merket i kartet</h2>
          <ErrorText>{lagre.error?.message ?? slett.error?.message}</ErrorText>
          {sted.points.length === 0 && (
            <p className="mt-1 text-sm text-muted">Ingenting ennå. Sjåføren kan også merke fra appen, der bilen står.</p>
          )}
          <ul className="mt-1 divide-y divide-line">
            {sted.points.map((p) => (
              <Rad
                key={p.id}
                punkt={p}
                valgt={valgt === p.id}
                onVelg={() => setValgt(p.id)}
                onForklaring={(note) => lagre.mutate({ id: p.id, body: { kind: p.kind, lat: p.lat, lon: p.lon, note } })}
                onSlett={async () => {
                  if (await bekreft({ tekst: `Slette «${punktType(p.kind).navn}»?`, ja: "Slett" })) slett.mutate(p.id);
                }}
              />
            ))}
          </ul>
        </section>
        <p className="px-1 text-sm text-muted">Notatet til sjåføren ligger under Oversikt. Skriv portkoden her og ikke i notatet, for notatet er med i eksport.</p>
      </div>
    </div>
  );
}

function Rad({ punkt, valgt, onVelg, onForklaring, onSlett }: { punkt: StedPunkt; valgt: boolean; onVelg: () => void; onForklaring: (t: string) => void; onSlett: () => void }) {
  const [tekst, setTekst] = useState(punkt.note ?? "");
  const type = punktType(punkt.kind);
  return (
    <li className="py-3" onFocus={onVelg}>
      <div className="flex items-center gap-3">
        <span className={"grid size-9 shrink-0 place-items-center rounded-control border-2 " + farge(punkt.kind)}>
          <Ikon navn={type.ikon} />
        </span>
        <div className="min-w-0 flex-1">
          <div className={valgt ? "font-semibold" : "font-medium"}>{type.navn}</div>
          {(punkt.nvdb_id || punkt.created_by_name) && (
            <div className="truncate text-sm text-muted">{punkt.nvdb_id ? "Fra Vegvesenet" : `Lagt til av ${punkt.created_by_name}`}</div>
          )}
        </div>
        <button type="button" aria-label={`Slett ${type.navn}`} onClick={onSlett} className="grid size-12 place-items-center rounded-control text-muted hover:bg-raised">
          <Ikon navn="slett" />
        </button>
      </div>
      <input
        aria-label={`Forklaring til ${type.navn}`}
        value={tekst}
        maxLength={200}
        placeholder={punkt.kind === "snoplass" ? "F.eks. bak boden, ikke mot gjerdet" : "Forklaring (valgfritt)"}
        onChange={(e) => setTekst(e.target.value)}
        onBlur={() => tekst.trim() !== (punkt.note ?? "") && onForklaring(tekst)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          e.currentTarget.blur();
        }}
        className="mt-2 h-12 w-full rounded-control border border-line bg-bg px-4 outline-none placeholder:text-muted focus:border-text"
      />
    </li>
  );
}

/** Koden er skjult til man ber om den, så den ikke står på skjermen når noen ser over skulderen. */
function Portkode({ stedId }: { stedId: string }) {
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
          <TextButton onClick={() => setNy(lagret)}>Endre</TextButton>
        </div>
      ) : (
        koder.isSuccess && (
          <SecondaryButton className="mt-3" onClick={() => setNy("")}>
            <Ikon navn="pluss" />
            Legg til kode
          </SecondaryButton>
        )
      )}
    </section>
  );
}

function Klikk({ onKlikk }: { onKlikk: ((lon: number, lat: number) => void) | null }) {
  useKartKlikk((e) => onKlikk?.(e.lngLat.lng, e.lngLat.lat));
  return null;
}
