// Rute: navn og steder i kjørerekkefølge. Klikk på et sted i kartet for å legge det til eller ta det ut.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useMemo, useState, type FormEvent } from "react";
import { useUlagret } from "../../lib/ulagret";
import { Ikon } from "../../ikoner";
import { avgrensning, GeoJsonLag, Kart, useKartKlikk } from "../../kart/Kart";
import { klikkbareStedLag, stedLag } from "../../kart/lag";
import { Markor } from "../../kart/Markor";
import { kunderQuery, lagreRute, leggIListe, ruterQuery, stederQuery } from "../../lib/drift";
import { avstandM, midtpunkt, visMeter } from "../../lib/geo";
import { stedTypeNavn } from "../../lib/tekst";
import type { Rute, Sted } from "../../lib/typer";
import { ruteRoute } from "../../router";
import { RodeRapport } from "./RodeRapport";
import { Empty, ErrorText, Field, PageHeader, PrimaryButton, SecondaryButton } from "../../ui";
import { Velger } from "../../Velger";
import { stedGeometri, stederSomGeoJson } from "../steder/felles";

export function RuteEditor() {
  const { id } = ruteRoute.useParams();
  const ruter = useQuery(ruterQuery);
  const steder = useQuery(stederQuery);
  const ny = id === "ny";
  const rute = ny ? null : ruter.data?.find((r) => r.id === id);
  if ((!ny && !rute) || !steder.data) {
    const feil = ruter.error ?? steder.error;
    if (ruter.isPending || steder.isPending) return null;
    return <ErrorText>{feil?.message ?? "Fant ikke ruten."}</ErrorText>;
  }
  return <Skjema key={id} rute={rute ?? null} steder={steder.data.filter((s) => !s.archived)} />;
}

function Skjema({ rute, steder }: { rute: Rute | null; steder: Sted[] }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [navn, setNavn] = useState(rute?.name ?? "");
  const [valgte, setValgte] = useState<string[]>(rute?.site_ids ?? []);
  const bilde = JSON.stringify([navn, valgte]);
  const [forste] = useState(bilde);
  const ulagret = useUlagret(bilde !== forste);

  const iRuta = useMemo(() => valgte.map((id) => steder.find((s) => s.id === id)).filter((s): s is Sted => !!s), [valgte, steder]);
  const kunder = useQuery(kunderQuery);

  // Stedene som ikke er med ennå. Når ruten har steder, står de nærmeste det siste først,
  // så man legger til i kjørerekkefølge uten å lete.
  const kandidater = useMemo(() => {
    const kundenavn = new Map((kunder.data ?? []).map((k) => [k.id, k.name]));
    const siste = iRuta.at(-1);
    const fra = siste ? midtpunkt(stedGeometri(siste)) : null;
    return steder
      .filter((s) => !valgte.includes(s.id))
      .map((s) => {
        const p = midtpunkt(stedGeometri(s));
        const m = fra && p ? avstandM(fra, p) : null;
        const detalj = [s.customer_id ? kundenavn.get(s.customer_id) : null, s.address, m !== null ? `${visMeter(Math.round(m))} unna` : null]
          .filter(Boolean)
          .join(" · ");
        return { id: s.id, navn: s.name, detalj: detalj || stedTypeNavn(s.kind), m };
      })
      .sort((a, b) => (a.m ?? 0) - (b.m ?? 0));
  }, [steder, valgte, iRuta, kunder.data]);

  const geojson = useMemo(() => stederSomGeoJson(steder), [steder]);
  const omfang = useMemo(
    () => avgrensning((iRuta.length ? iRuta : steder).map(stedGeometri)),
    [iRuta, steder],
  );

  const veksle = (id: string) => setValgte((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id]));
  const flytt = (i: number, d: -1 | 1) =>
    setValgte((v) => {
      const n = v.slice();
      [n[i], n[i + d]] = [n[i + d], n[i]];
      return n;
    });

  const lagre = useMutation({
    meta: { melding: (arkiv) => (arkiv ? "Ruten er arkivert" : "Ruten er lagret") },
    mutationFn: (archived: boolean) => lagreRute(rute?.id ?? null, { name: navn.trim(), site_ids: valgte, archived }),
    onSuccess: (lagret) => {
      leggIListe(queryClient, "ruter", lagret);
      ulagret.slipp();
      navigate({ to: "/ruter" });
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (navn.trim()) lagre.mutate(false);
  }

  return (
    <form onSubmit={onSubmit} className="flex h-full flex-col gap-5">
      {ulagret.dialog}
      <PageHeader over="Ruter" title={rute?.name ?? "Ny rute"}>
        <SecondaryButton onClick={() => navigate({ to: "/ruter" })}>Avbryt</SecondaryButton>
      </PageHeader>
      <div className="flex min-h-0 flex-1 flex-wrap gap-5">
        <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-4 self-start rounded-card bg-surface shadow-card p-4 lg:max-w-md">
          <Field label="Navn på ruten" value={navn} onChange={(e) => setNavn(e.target.value)} required autoFocus={!rute} />
          <div>
            <div className="mb-1 text-sm text-muted">Steder i kjørerekkefølge</div>
            {iRuta.length === 0 ? (
              <Empty>Klikk på steder i kartet, eller velg under.</Empty>
            ) : (
              <ol className="divide-y divide-line rounded-control border border-line">
                {iRuta.map((s, i) => (
                  <li key={s.id} className="flex items-center gap-2 py-1 pr-1 pl-3">
                    <span className="tall w-6 text-sm font-semibold text-muted">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold">{s.name}</div>
                      <div className="truncate text-xs text-muted">{stedTypeNavn(s.kind)}</div>
                    </div>
                    <IkonKnapp navn="opp" etikett={`Flytt ${s.name} opp`} onClick={() => flytt(i, -1)} disabled={i === 0} />
                    <IkonKnapp navn="ned" etikett={`Flytt ${s.name} ned`} onClick={() => flytt(i, 1)} disabled={i === iRuta.length - 1} />
                    <IkonKnapp navn="fjern" etikett={`Ta ${s.name} ut av ruten`} onClick={() => veksle(s.id)} />
                  </li>
                ))}
              </ol>
            )}
          </div>
          <Velger
            etikett="Legg til sted"
            plassholder={iRuta.length ? "Søk sted, nærmeste først" : "Søk sted eller kunde"}
            valg={kandidater}
            verdi=""
            onVelg={(id) => id && veksle(id)}
            tomEtterValg
          />
          <ErrorText>{lagre.error?.message}</ErrorText>
          <PrimaryButton type="submit" disabled={!navn.trim() || lagre.isPending}>
            <span className="inline-flex items-center gap-2">
              <Ikon navn="lagre" />
              Lagre rute
            </span>
          </PrimaryButton>
          {rute && (
            <SecondaryButton onClick={() => lagre.mutate(true)} disabled={lagre.isPending}>
              Arkiver ruten
            </SecondaryButton>
          )}
          {rute && <RodeRapport ruteId={rute.id} ruteNavn={rute.name} />}
        </div>
        <Kart className="min-h-[520px] flex-[999_1_520px]" avgrens={omfang}>
          <GeoJsonLag id="steder" data={geojson} lag={stedLag("steder")} />
          <VelgFraKart onVelg={veksle} />
          {iRuta.map((s, i) =>
            s.lat != null && s.lon != null ? (
              <Markor key={s.id} lon={s.lon} lat={s.lat}>
                <span className="tall grid size-7 -translate-y-5 place-items-center rounded-full border-2 border-on-action bg-surface text-sm font-semibold text-text">
                  {i + 1}
                </span>
              </Markor>
            ) : null,
          )}
        </Kart>
      </div>
    </form>
  );
}

function VelgFraKart({ onVelg }: { onVelg: (id: string) => void }) {
  useKartKlikk((e) => {
    const id = e.features?.[0]?.properties?.id;
    if (typeof id === "string") onVelg(id);
  }, klikkbareStedLag("steder"));
  return null;
}

function IkonKnapp({
  navn,
  etikett,
  ...rest
}: { navn: "opp" | "ned" | "fjern"; etikett: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      aria-label={etikett}
      title={etikett}
      {...rest}
      className="grid size-12 place-items-center rounded-control text-muted hover:bg-raised disabled:opacity-30"
    >
      <Ikon navn={navn} />
    </button>
  );
}
