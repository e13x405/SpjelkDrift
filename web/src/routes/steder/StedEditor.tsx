// Nytt eller endret sted: tegn vei (følger veien), område eller punkt, og fyll inn detaljene.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { Geometry } from "geojson";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Ikon, type IkonNavn } from "../../ikoner";
import { Adressesok } from "../../kart/Adressesok";
import { avgrensning, GeoJsonLag, Kart, useKart, useKartKlikk } from "../../kart/Kart";
import { stedLag, tegneLag } from "../../kart/lag";
import { useTegning, type Verktoy } from "../../kart/tegning";
import { useApper } from "../../lib/apper";
import { useUlagret } from "../../lib/ulagret";
import { kunderQuery, lagreKunde, lagreSted, leggIListe, stederQuery } from "../../lib/drift";
import { visAreal, visMeter } from "../../lib/geo";
import { stedTyper, visMinutter } from "../../lib/tekst";
import type { Sted, StedType } from "../../lib/typer";
import { stedEditorRoute } from "../../router";
import { ErrorText, Field, PageHeader, PrimaryButton, SecondaryButton, TextArea } from "../../ui";
import { huskValg, Valgknapper, Velger } from "../../Velger";
import { stedGeometri, stederSomGeoJson } from "./felles";
import { BrannvernPanel } from "./BrannvernPanel";
import { ByggetPanel } from "./ByggetPanel";
import { StedFaner } from "./StedFaner";
import { TilSjaforen } from "./TilSjaforen";
import { Dokumenter } from "./Dokumenter";
import { Rapport } from "./Rapport";
import { Vedlikeholdsplan } from "./Vedlikeholdsplan";
import { Feilmelding } from "./Feilmelding";
import { SisteTurer } from "./SisteTurer";
import { Historikk } from "../Historikk";
import { orgQuery } from "../../lib/queries";
import { appRoute } from "../../router";

export function StedEditor() {
  const { id } = stedEditorRoute.useParams();
  const { kunde, fane: sokFane } = stedEditorRoute.useSearch();
  const steder = useQuery(stederQuery);
  const ny = id === "ny";
  const sted = ny ? null : steder.data?.find((s) => s.id === id);

  if (!ny && !sted) {
    return steder.isPending ? null : <ErrorText>{steder.error?.message ?? "Fant ikke stedet."}</ErrorText>;
  }
  // key gjør at skjemaet starter på nytt når man bytter sted.
  return <Skjema key={id} sted={sted ?? null} kundeId={kunde} fraSok={sokFane} andre={(steder.data ?? []).filter((s) => s.id !== id && !s.archived)} />;
}

const verktoyFraType = (k: StedType): Verktoy =>
  k === "vei" ? "vei" : k === "parkering" || k === "naering" ? "omrade" : "punkt";

const verktoyListe: { id: Verktoy; navn: string; ikon: IkonNavn; hjelp: string }[] = [
  { id: "vei", navn: "Vei", ikon: "vei", hjelp: "Klikk langs veien. Streken følger veien mellom klikkene av seg selv." },
  {
    id: "omrade",
    navn: "Område",
    ikon: "omrade",
    hjelp: "Klikk rundt hjørnene på området, for eksempel en parkeringsplass. Flaten lukkes av seg selv.",
  },
  { id: "punkt", navn: "Punkt", ikon: "punkt", hjelp: "Klikk der stedet er, for eksempel en innkjørsel." },
];

/** Hva neste klikk gjør, ut fra hvor langt man har kommet. */
function nesteSteg(v: Verktoy, antall: number): string | null {
  if (v === "vei") {
    if (antall === 0) return "1. Klikk der veien starter.";
    if (antall === 1) return "2. Klikk et stykke lenger bort på veien.";
    return `${antall} punkter. Klikk videre for å forlenge, eller fyll inn og lagre. Angre tar bort siste punkt.`;
  }
  if (v === "omrade") {
    if (antall < 3) return `Klikk hjørnene på området (${antall} av minst 3).`;
    return `${antall} hjørner. Flaten lukkes av seg selv. Klikk flere hjørner, eller lagre.`;
  }
  return antall === 0 ? null : "Punktet er satt. Klikk et annet sted i kartet for å flytte det.";
}

function Skjema({ sted, kundeId, fraSok, andre }: { sted: Sted | null; kundeId?: string; fraSok?: "oversikt" | "sjafor" | "aktivitet" | "dokumenter"; andre: Sted[] }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const kunder = useQuery(kunderQuery);
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const apper = useApper();
  const brannvernPa = apper.bygg && !!org.data?.modules.some((m) => m.module === "brannvern" && m.enabled);
  const vedlikeholdPa = apper.bygg && !!org.data?.modules.some((m) => m.module === "vedlikehold" && m.enabled);
  const feilmeldingPa = apper.bygg && !!org.data?.modules.some((m) => m.module === "feilmelding" && m.enabled);
  const start = sted ? stedGeometri(sted) : null;
  const tegning = useTegning(start);

  const [navn, setNavn] = useState(sted?.name ?? "");
  const [type, setType] = useState<StedType>(sted?.kind ?? "privat");
  const [adresse, setAdresse] = useState(sted?.address ?? "");
  const [kunde, setKunde] = useState(sted?.customer_id ?? kundeId ?? "");
  const [radius, setRadius] = useState(String(sted?.radius_m ?? 25));
  const [notat, setNotat] = useState(sted?.note ?? "");
  const [tid, setTid] = useState(sted?.plan_minutes ? String(sted.plan_minutes) : "");
  const bilde = JSON.stringify([navn, type, adresse, kunde, radius, notat, tid, tegning.geometri]);
  const [forste] = useState(bilde);
  const ulagret = useUlagret(bilde !== forste);
  const [leggTilNeste, setLeggTilNeste] = useState(false);
  const [flyTil, setFlyTil] = useState<[number, number] | null>(null);

  // Ctrl/Cmd+Z angrer siste klikk når man ikke skriver i et felt.
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      const iFelt = (e.target as HTMLElement).closest("input, textarea, select");
      if (!iFelt && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        tegning.angre();
      }
    };
    window.addEventListener("keydown", fn);
    return () => window.removeEventListener("keydown", fn);
  });

  const kundevalg = useMemo(
    () =>
      (kunder.data ?? [])
        .filter((k) => !k.archived || k.id === kunde)
        .map((k) => ({ id: k.id, navn: k.name, detalj: [k.customer_number, k.address].filter(Boolean).join(" · ") || undefined })),
    [kunder.data, kunde],
  );

  function velgKunde(id: string) {
    setKunde(id);
    // Privatkunder bor som regel der det skal brøytes: foreslå adressen deres.
    const k = kunder.data?.find((x) => x.id === id);
    if (k?.address && !adresse.trim() && k.kind === "privat") setAdresse(k.address);
    if (k && !navn.trim() && type === "privat") setNavn(k.name);
  }

  // Ny kunde rett fra feltet, med bare navnet. Resten fylles inn på kundesiden senere.
  const nyKunde = useMutation({
    mutationFn: (tekst: string) => {
      const navnet = tekst.trim();
      if (!navnet) throw new Error("Skriv navnet på kunden i feltet først.");
      return lagreKunde(null, { name: navnet, kind: type === "privat" ? "privat" : "bedrift" });
    },
    onSuccess: (k) => {
      leggIListe(queryClient, "kunder", k);
      setKunde(k.id);
      huskValg("kunde", k.id);
    },
  });

  const andreGeo = useMemo(() => stederSomGeoJson(andre), [andre]);
  const omfang = useMemo(() => avgrensning(start ? [start] : andre.map(stedGeometri)), [start, andre]);

  const lagre = useMutation({
    meta: { melding: "Stedet er lagret" },
    mutationFn: () => {
      const g = tegning.geometri as Geometry;
      const punkt = g.type === "Point" ? g.coordinates : null;
      return lagreSted(sted?.id ?? null, {
        name: navn.trim(),
        kind: type,
        address: adresse.trim() || null,
        customer_id: kunde || null,
        radius_m: Number(radius) || null,
        note: notat.trim() || null,
        plan_minutes: Number(tid) || null,
        geometry: { ...g },
        lat: punkt ? punkt[1] : null,
        lon: punkt ? punkt[0] : null,
      });
    },
    onSuccess: (lagret) => {
      leggIListe(queryClient, "steder", lagret);
      ulagret.slipp();
      // «Lagre og legg til neste» beholder kunden, så flere steder hos samme kunde går raskt.
      if (leggTilNeste && !sted) navigate({ to: "/steder/$id", params: { id: "ny" }, search: lagret.customer_id ? { kunde: lagret.customer_id } : {} });
      else navigate({ to: "/steder" });
    },
  });

  const arkiver = useMutation({
    meta: { melding: "Stedet er arkivert" },
    mutationFn: () =>
      lagreSted(sted!.id, {
        name: sted!.name,
        kind: sted!.kind,
        address: sted!.address,
        customer_id: sted!.customer_id,
        radius_m: sted!.radius_m,
        note: sted!.note,
        plan_minutes: sted!.plan_minutes,
        geometry: sted!.geometry,
        lat: sted!.lat,
        lon: sted!.lon,
        archived: true,
      }),
    onSuccess: (lagret) => {
      leggIListe(queryClient, "steder", lagret);
      ulagret.slipp();
      navigate({ to: "/steder" });
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (kanLagre) lagre.mutate();
  }

  const kanLagre = navn.trim().length > 0 && !!tegning.geometri && !tegning.venter;
  const aktivt = verktoyListe.find((v) => v.id === tegning.verktoy)!;

  const [redigerer, setRedigerer] = useState(!sted);
  const fane = sted ? (fraSok ?? "oversikt") : "oversikt";
  // Åpnes stedet uten valgt fane, starter det på fanen til appen du kom fra: Bygg → Utstyr, Brøyting → Aktivitet.
  useEffect(() => {
    if (!sted || fraSok) return;
    let fra: string | null = null;
    try {
      fra = sessionStorage.getItem("sd-kom-fra");
    } catch {
      return;
    }
    if (fra === "bygg" && apper.bygg) navigate({ to: "/steder/$id/bygget", params: { id: sted.id }, replace: true });
    else if (fra === "broyting") navigate({ to: "/steder/$id", params: { id: sted.id }, search: { fane: "aktivitet" }, replace: true });
  }, [sted, fraSok, navigate]);
  const kanTegne = redigerer;

  return (
    <form onSubmit={onSubmit} className="flex h-full flex-col gap-4">
      {ulagret.dialog}
      <PageHeader over="Steder" title={sted ? sted.name : "Nytt sted"}>
        <SecondaryButton onClick={() => navigate({ to: "/steder" })}>{sted ? "Tilbake" : "Avbryt"}</SecondaryButton>
      </PageHeader>
      {sted && <StedFaner stedId={sted.id} aktiv={fane} />}

      <div className={"flex min-h-0 flex-1 flex-wrap items-stretch gap-5 " + (fane === "oversikt" ? "" : "hidden")}>
        <div className="flex min-w-0 flex-[999_1_420px] flex-col gap-3 self-start sm:sticky sm:top-0">
          {kanTegne ? (
            <div className="flex flex-wrap items-center gap-1.5 rounded-card bg-surface p-2">
              {verktoyListe.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  aria-pressed={tegning.verktoy === v.id}
                  onClick={() => tegning.setVerktoy(v.id)}
                  className={
                    "flex h-12 items-center gap-2 rounded-control px-3.5 font-medium " +
                    (tegning.verktoy === v.id ? "bg-raised" : "hover:bg-raised")
                  }
                >
                  <Ikon navn={v.ikon} className={tegning.verktoy === v.id ? "text-link" : "text-muted"} />
                  {v.navn}
                </button>
              ))}
              <button
                type="button"
                onClick={tegning.angre}
                disabled={tegning.tom}
                className="flex h-12 items-center gap-2 rounded-control px-3.5 font-medium hover:bg-raised disabled:opacity-40"
              >
                <Ikon navn="angre" className="text-muted" />
                Angre
              </button>
              {!tegning.tom && (
                <button
                  type="button"
                  onClick={tegning.nullstill}
                  className="flex h-12 items-center gap-2 rounded-control px-3.5 font-medium hover:bg-raised"
                >
                  <Ikon navn="slett" className="text-muted" />
                  Start på nytt
                </button>
              )}
              {tegning.verktoy === "vei" && (
                <label className="flex min-h-12 cursor-pointer items-center gap-2.5 px-2 text-sm font-medium">
                  <input
                    type="checkbox"
                    className="size-5 accent-[var(--sd-link)]"
                    checked={tegning.folgVeien}
                    onChange={(e) => tegning.setFolgVeien(e.target.checked)}
                  />
                  Følg veien
                </label>
              )}
              {!!(tegning.mal.lengde || tegning.mal.areal) && (
                <span className="tall ml-auto px-2 text-sm font-semibold">
                  {tegning.mal.lengde ? visMeter(tegning.mal.lengde) : visAreal(tegning.mal.areal!)}
                </span>
              )}
              <p className="w-full px-2 pb-1 text-[13px] leading-5 text-muted" aria-live="polite">
                {tegning.verktoy === "vei" && tegning.venter
                  ? "Finner veien …"
                  : (nesteSteg(tegning.verktoy, tegning.antall) ?? aktivt.hjelp)}
              </p>
              {tegning.verktoy === "vei" && tegning.folgVeien && tegning.snapperIkke && (
                <p className="w-full rounded-control bg-warn-bg px-3 py-2 text-[13px] leading-5 text-warn">
                  Veisnapping er ikke satt opp på serveren ennå, så streken går rett mellom klikkene.
                </p>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-muted">Trykk på «Endre plassering» for å tegne stedet på nytt.</p>
              <SecondaryButton onClick={() => setRedigerer(true)}>
                <span className="inline-flex items-center gap-2">
                  <Ikon navn="vei" />
                  Endre plassering
                </span>
              </SecondaryButton>
            </div>
          )}
          <div className="flex h-[calc(100vh-17rem)] min-h-[400px] flex-col">
            <Kart className="flex-1" avgrens={omfang} markor={kanTegne ? "crosshair" : undefined}>
              <GeoJsonLag id="andre" data={andreGeo} lag={stedLag("andre")} />
              <GeoJsonLag id="tegning" data={tegning.visning} lag={tegneLag()} />
              {kanTegne && <Klikk onKlikk={(p) => tegning.klikk(p)} />}
              <FlyTil mal={flyTil} />
            </Kart>
          </div>
        </div>

        <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-4 self-start rounded-card bg-surface p-4 xl:max-w-md">
          <Field label="Navn" value={navn} onChange={(e) => setNavn(e.target.value)} required autoFocus={!sted} />
          <Valgknapper
            etikett="Type"
            valg={stedTyper}
            verdi={type}
            onVelg={(ny) => {
              setType(ny);
              // Verktøyet følger typen til man har begynt å tegne.
              if (tegning.tom) tegning.setVerktoy(verktoyFraType(ny));
            }}
          />
          <Velger
            etikett="Kunde"
            husk="kunde"
            tomValg="Ingen kunde"
            plassholder="Søk kunde"
            valg={kundevalg}
            verdi={kunde}
            onVelg={velgKunde}
            nyTekst="Ny kunde"
            onNy={(tekst) => nyKunde.mutate(tekst)}
          />
          <ErrorText>{nyKunde.error?.message}</ErrorText>
          <Adressesok
            verdi={adresse}
            onEndre={setAdresse}
            onVelg={(t) => {
              // Uten navn blir adressen navnet («Storgata 1»), som kan endres etterpå.
              if (!navn.trim()) setNavn(t.tekst.split(",")[0]);
              setFlyTil([t.lon, t.lat]);
              if (kanTegne && tegning.verktoy === "punkt" && tegning.tom) tegning.klikk([t.lon, t.lat]);
            }}
          />
          <details className="group" open={!!sted?.note || !!sted?.plan_minutes}>
            <summary className="flex min-h-12 cursor-pointer list-none items-center text-sm font-medium text-muted">
              Notat og flere valg
            </summary>
            <div className="flex flex-col gap-4 pt-2">
              <div>
                <Field
                  label="Tid på stedet (minutter)"
                  type="number"
                  min={1}
                  max={1440}
                  inputMode="numeric"
                  value={tid}
                  onChange={(e) => setTid(e.target.value)}
                  placeholder={sted?.typical_minutes ? `Typisk ${sted.typical_minutes}` : "Valgfritt"}
                />
                <p className="mt-1 text-sm text-muted">
                  {sted?.typical_minutes
                    ? `Typisk ${visMinutter(sted.typical_minutes)}, målt på de siste ${sted.visits_counted} besøkene. La feltet stå tomt for å bruke den.`
                    : "Brukes til å regne ut hvor lang tid en rute tar. Uten tid brukes typisk tid fra turene, når stedet er besøkt minst to ganger."}
                </p>
              </div>
              <TextArea label="Notat til sjåføren" value={notat} onChange={(e) => setNotat(e.target.value)} />
              <Field
                label="Regnes som besøkt innenfor (meter)"
                type="number"
                min={5}
                max={500}
                inputMode="numeric"
                value={radius}
                onChange={(e) => setRadius(e.target.value)}
              />
            </div>
          </details>
          {sted && apper.bygg && <ByggetPanel stedId={sted.id} />}
          <ErrorText>{lagre.error?.message ?? arkiver.error?.message}</ErrorText>
          {!tegning.geometri && <p className="text-sm text-muted">Tegn stedet i kartet før du lagrer.</p>}
          <PrimaryButton type="submit" disabled={!kanLagre || lagre.isPending} onClick={() => setLeggTilNeste(false)}>
            <span className="inline-flex items-center gap-2">
              <Ikon navn="lagre" />
              Lagre sted
            </span>
          </PrimaryButton>
          {!sted && (
            <SecondaryButton
              type="submit"
              disabled={!kanLagre || lagre.isPending}
              onClick={() => setLeggTilNeste(true)}
            >
              Lagre og legg til neste
            </SecondaryButton>
          )}
          {sted && (
            <button
              type="button"
              onClick={() => arkiver.mutate()}
              disabled={arkiver.isPending}
              className="min-h-12 text-sm font-medium text-muted hover:text-text"
            >
              Arkiver stedet
            </button>
          )}
        </div>
      </div>

      {sted && fane === "sjafor" && <TilSjaforen sted={sted} />}
      {sted && fane === "aktivitet" && (
        <div className="grid items-start gap-5 md:grid-cols-2 xl:grid-cols-3">
          <div className="space-y-4 rounded-card bg-surface p-4">
            <SisteTurer stedId={sted.id} />
            <Rapport stedId={sted.id} stedNavn={sted.name} />
          </div>
          {(feilmeldingPa || brannvernPa || vedlikeholdPa) && (
            <div className="space-y-4 rounded-card bg-surface p-4">
              {feilmeldingPa && <Feilmelding stedId={sted.id} stedNavn={sted.name} />}
              {brannvernPa && <BrannvernPanel stedId={sted.id} stedNavn={sted.name} />}
              {vedlikeholdPa && <Vedlikeholdsplan stedId={sted.id} stedNavn={sted.name} />}
            </div>
          )}
          <div className="rounded-card bg-surface p-4">
            <Historikk entity="site" id={sted.id} />
          </div>
        </div>
      )}
      {sted && fane === "dokumenter" && (
        <div className="rounded-card bg-surface p-4">
          <Dokumenter stedId={sted.id} />
        </div>
      )}
    </form>
  );
}

function Klikk({ onKlikk }: { onKlikk: (p: [number, number]) => void }) {
  useKartKlikk((e) => onKlikk([e.lngLat.lng, e.lngLat.lat]));
  return null;
}

function FlyTil({ mal }: { mal: [number, number] | null }) {
  const kart = useKart();
  useEffect(() => {
    if (kart && mal) kart.flyTo({ center: mal, zoom: Math.max(kart.getZoom(), 17) });
  }, [kart, mal]);
  return null;
}
