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
import { useUlagret } from "../../lib/ulagret";
import { kunderQuery, lagreKunde, lagreSted, leggIListe, stederQuery } from "../../lib/drift";
import { visAreal, visMeter } from "../../lib/geo";
import { stedTyper } from "../../lib/tekst";
import type { Sted, StedType } from "../../lib/typer";
import { stedEditorRoute } from "../../router";
import { ErrorText, Field, PageHeader, PrimaryButton, SecondaryButton, TextArea } from "../../ui";
import { huskValg, Valgknapper, Velger } from "../../Velger";
import { stedGeometri, stederSomGeoJson } from "./felles";
import { BrannvernPanel } from "./BrannvernPanel";
import { ByggetPanel } from "./ByggetPanel";
import { StedFaner } from "./StedFaner";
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
  const { kunde } = stedEditorRoute.useSearch();
  const steder = useQuery(stederQuery);
  const ny = id === "ny";
  const sted = ny ? null : steder.data?.find((s) => s.id === id);

  if (!ny && !sted) {
    return steder.isPending ? null : <ErrorText>{steder.error?.message ?? "Fant ikke stedet."}</ErrorText>;
  }
  // key gjør at skjemaet starter på nytt når man bytter sted.
  return <Skjema key={id} sted={sted ?? null} kundeId={kunde} andre={(steder.data ?? []).filter((s) => s.id !== id && !s.archived)} />;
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

function Skjema({ sted, kundeId, andre }: { sted: Sted | null; kundeId?: string; andre: Sted[] }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const kunder = useQuery(kunderQuery);
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const brannvernPa = !!org.data?.modules.some((m) => m.module === "brannvern" && m.enabled);
  const vedlikeholdPa = !!org.data?.modules.some((m) => m.module === "vedlikehold" && m.enabled);
  const feilmeldingPa = !!org.data?.modules.some((m) => m.module === "feilmelding" && m.enabled);
  const start = sted ? stedGeometri(sted) : null;
  const tegning = useTegning(start);

  const [navn, setNavn] = useState(sted?.name ?? "");
  const [type, setType] = useState<StedType>(sted?.kind ?? "privat");
  const [adresse, setAdresse] = useState(sted?.address ?? "");
  const [kunde, setKunde] = useState(sted?.customer_id ?? kundeId ?? "");
  const [radius, setRadius] = useState(String(sted?.radius_m ?? 25));
  const [notat, setNotat] = useState(sted?.note ?? "");
  const bilde = JSON.stringify([navn, type, adresse, kunde, radius, notat, tegning.geometri]);
  const [forste] = useState(bilde);
  const ulagret = useUlagret(bilde !== forste);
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
        geometry: { ...g },
        lat: punkt ? punkt[1] : null,
        lon: punkt ? punkt[0] : null,
      });
    },
    onSuccess: (lagret) => {
      leggIListe(queryClient, "steder", lagret);
      ulagret.slipp();
      navigate({ to: "/steder" });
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

  return (
    <form onSubmit={onSubmit} className="flex h-full flex-col gap-5">
      {ulagret.dialog}
      <PageHeader over="Steder" title={sted ? sted.name : "Nytt sted"}>
        <SecondaryButton onClick={() => navigate({ to: "/steder" })}>Avbryt</SecondaryButton>
      </PageHeader>
      {sted && <StedFaner stedId={sted.id} aktiv="oversikt" />}
      <div className="flex min-h-0 flex-1 flex-wrap items-stretch gap-5">
        <div className="flex w-full flex-col gap-1 self-start rounded-card bg-surface p-3 sm:w-[220px] sm:flex-none">
          <div className="px-1.5 pt-1 pb-2 text-xs font-semibold tracking-wider text-muted uppercase">Tegn</div>
          <div className="grid grid-cols-2 gap-1 sm:flex sm:flex-col">
          {verktoyListe.map((v) => (
            <button
              key={v.id}
              type="button"
              aria-pressed={tegning.verktoy === v.id}
              onClick={() => tegning.setVerktoy(v.id)}
              className={
                "flex h-12 items-center gap-2.5 rounded-control border px-3.5 text-left " +
                (tegning.verktoy === v.id
                  ? "border-text bg-bg font-medium"
                  : "border-transparent font-medium hover:bg-raised")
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
            className="flex h-12 items-center gap-2.5 rounded-control border border-transparent px-3.5 font-medium hover:bg-raised disabled:opacity-40"
          >
            <Ikon navn="angre" className="text-muted" />
            Angre
          </button>
          </div>
          {!tegning.tom && (
            <button
              type="button"
              onClick={tegning.nullstill}
              className="flex h-12 items-center gap-2.5 rounded-control border border-transparent px-3.5 text-left font-medium hover:bg-raised"
            >
              <Ikon navn="slett" className="text-muted" />
              Start på nytt
            </button>
          )}
          <p className="mx-1.5 mt-2 text-[13px] leading-5 text-muted" aria-live="polite">
            {nesteSteg(tegning.verktoy, tegning.antall) ?? aktivt.hjelp}
          </p>
          {tegning.verktoy === "vei" && (
            <label className="mx-1.5 mt-2 flex min-h-12 cursor-pointer items-center gap-3 text-sm font-medium">
              <input
                type="checkbox"
                className="size-5 accent-[var(--sd-link)]"
                checked={tegning.folgVeien}
                onChange={(e) => tegning.setFolgVeien(e.target.checked)}
              />
              Følg veien
            </label>
          )}
          {tegning.verktoy === "vei" && tegning.venter && (
            <p className="mx-1.5 mt-1 text-[13px] text-muted">Finner veien …</p>
          )}
          {tegning.verktoy === "vei" && tegning.folgVeien && tegning.snapperIkke && (
            <p className="mt-2 rounded-control bg-warn-bg px-3 py-2 text-[13px] leading-5 text-warn">
              Veisnapping er ikke satt opp på serveren ennå, så streken går rett mellom klikkene.
            </p>
          )}
          {!!(tegning.mal.lengde || tegning.mal.areal) && (
            <p className="tall mx-1.5 mt-2 text-sm font-semibold">
              {tegning.mal.lengde ? visMeter(tegning.mal.lengde) : visAreal(tegning.mal.areal!)}
            </p>
          )}
        </div>

        <div className="flex h-[min(75vh,720px)] min-h-[420px] flex-[999_1_380px] flex-col self-start sm:sticky sm:top-0">
        <Kart className="flex-1" avgrens={omfang} markor="crosshair">
          <GeoJsonLag id="andre" data={andreGeo} lag={stedLag("andre")} />
          <GeoJsonLag id="tegning" data={tegning.visning} lag={tegneLag()} />
          <Klikk onKlikk={(p) => tegning.klikk(p)} />
          <FlyTil mal={flyTil} />
        </Kart>
        </div>

        <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-4 self-start rounded-card bg-surface p-4 lg:max-w-sm">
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
          <Adressesok
            verdi={adresse}
            onEndre={setAdresse}
            onVelg={(t) => {
              // Uten navn blir adressen navnet («Storgata 1»), som kan endres etterpå.
              if (!navn.trim()) setNavn(t.tekst.split(",")[0]);
              setFlyTil([t.lon, t.lat]);
              if (tegning.verktoy === "punkt" && tegning.tom) tegning.klikk([t.lon, t.lat]);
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
          <Field
            label="Regnes som besøkt innenfor (meter)"
            type="number"
            min={5}
            max={500}
            inputMode="numeric"
            value={radius}
            onChange={(e) => setRadius(e.target.value)}
          />
          <TextArea label="Notat til sjåføren" value={notat} onChange={(e) => setNotat(e.target.value)} />
          {sted && <SisteTurer stedId={sted.id} />}
          {sted && feilmeldingPa && <Feilmelding stedId={sted.id} stedNavn={sted.name} />}
          {sted && <ByggetPanel stedId={sted.id} />}
          {sted && brannvernPa && <BrannvernPanel stedId={sted.id} stedNavn={sted.name} />}
          {sted && (
            <div id="dokumenter" className="scroll-mt-4">
              <Dokumenter stedId={sted.id} />
            </div>
          )}
          {sted && vedlikeholdPa && <Vedlikeholdsplan stedId={sted.id} stedNavn={sted.name} />}
          {sted && <Rapport stedId={sted.id} stedNavn={sted.name} />}
          {sted && <Historikk entity="site" id={sted.id} />}
          <ErrorText>{lagre.error?.message ?? arkiver.error?.message}</ErrorText>
          {!tegning.geometri && <p className="text-sm text-muted">Tegn stedet i kartet før du lagrer.</p>}
          <PrimaryButton type="submit" disabled={!kanLagre || lagre.isPending}>
            <span className="inline-flex items-center gap-2">
              <Ikon navn="lagre" />
              Lagre sted
            </span>
          </PrimaryButton>
          {sted && (
            <SecondaryButton onClick={() => arkiver.mutate()} disabled={arkiver.isPending}>
              Arkiver stedet
            </SecondaryButton>
          )}
        </div>
      </div>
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
