// Nytt eller endret sted: tegn vei (følger veien), område eller punkt, og fyll inn detaljene.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { FeatureCollection, Geometry } from "geojson";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Ikon, type IkonNavn } from "../../ikoner";
import { Adressesok, finnAdresse } from "../../kart/Adressesok";
import { avgrensning, GeoJsonLag, Kart, useKart, useKartKlikk } from "../../kart/Kart";
import { stedLag, tegneLag } from "../../kart/lag";
import { arealAv, erOmrade } from "../../kart/former";
import { OmradeFormKart, OmradeFormPanel, useOmradeForm } from "../../kart/OmradeForm";
import { useTegning, type Verktoy } from "../../kart/tegning";
import { useAngre } from "../../lib/angre";
import { useApper } from "../../lib/apper";
import { bekreft } from "../../lib/bekreft";
import { useUlagret } from "../../lib/ulagret";
import { alleStederQuery, kunderQuery, lagreKunde, lagreSted, leggIListe, ruterQuery, stederQuery } from "../../lib/drift";
import { visAreal, visMeter } from "../../lib/geo";
import { stedTyper, visMinutter } from "../../lib/tekst";
import type { Kunde, Sted, StedInn, StedType } from "../../lib/typer";
import { stedEditorRoute } from "../../router";
import { ErrorText, Field, Laster, PageHeader, PrimaryButton, SecondaryButton, TextArea, Utvid } from "../../ui";
import { huskValg, Valgknapper, Velger } from "../../Velger";
import { leggEtterPaRutene, useLeggPaRute } from "../kunder/leggPaRute";
import { visMelding } from "../../lib/melding";
import { stedGeometri, stedInn, stederSomGeoJson } from "./felles";
import { StedVisning } from "./StedVisning";

export function StedEditor() {
  const { id } = stedEditorRoute.useParams();
  // key gjør at visningen og skjemaet starter på nytt når man bytter sted.
  return <StedSide key={id} id={id} />;
}

function StedSide({ id }: { id: string }) {
  const { kunde, fane } = stedEditorRoute.useSearch();
  const { bygg } = useApper();
  const navigate = useNavigate();
  const ny = id === "ny";
  const [endrer, setEndrer] = useState(ny);
  // «Lagre og legg til neste» gir et tomt skjema, med samme rute som sist.
  const [neste, setNeste] = useState({ nr: 0, rute: "" });
  const steder = useQuery(stederQuery);
  const aktivt = steder.data?.find((s) => s.id === id);
  // Et arkivert sted ligger ikke i den vanlige listen.
  const arkiv = useQuery({ ...alleStederQuery, enabled: !ny && steder.isSuccess && !aktivt });
  const sted = ny ? null : (aktivt ?? arkiv.data?.find((s) => s.id === id));

  // Kommer man fra Bygg uten valgt fane, starter stedet på Utstyr.
  useEffect(() => {
    if (ny || fane || !bygg) return;
    try {
      if (sessionStorage.getItem("sd-kom-fra") === "bygg") void navigate({ to: "/steder/$id/bygget", params: { id }, replace: true });
    } catch {
      // Uten lagring åpner stedet på Oversikt.
    }
  }, [id, ny, fane, bygg, navigate]);

  if (!ny && !sted) {
    if (steder.isPending || arkiv.isFetching) return <Laster />;
    return <ErrorText>{steder.error?.message ?? arkiv.error?.message ?? "Fant ikke stedet."}</ErrorText>;
  }
  if (sted && !endrer) return <StedVisning sted={sted} fane={fane ?? "oversikt"} endre={() => setEndrer(true)} />;
  return <Skjema key={neste.nr} sted={sted ?? null} kundeId={kunde} startRute={neste.rute} ferdig={() => setEndrer(false)} nesteSted={(rute) => setNeste((n) => ({ nr: n.nr + 1, rute }))} andre={(steder.data ?? []).filter((s) => s.id !== id && !s.archived)} />;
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

/** Det som er vanligst å brøyte hos kunden. Kan byttes med ett trykk. */
const typeForKunde: Record<Kunde["kind"], StedType> = { privat: "privat", bedrift: "parkering", offentlig: "vei" };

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

function Skjema({ sted, kundeId, startRute, ferdig, nesteSted, andre }: { sted: Sted | null; kundeId?: string; startRute: string; ferdig: () => void; nesteSted: (rute: string) => void; andre: Sted[] }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const kunder = useQuery(kunderQuery);
  const start = sted ? stedGeometri(sted) : null;
  // Et område som er lukket, endres som former: flere flater, øyer og hjørner som kan dras.
  const [flate, setFlate] = useState<Geometry | null>(() => (start && erOmrade(start) ? start : null));
  const flatehistorie = useAngre(flate, setFlate);
  const tegning = useTegning(flate ? { type: "Polygon", coordinates: [[]] } : start);
  const former = tegning.verktoy === "omrade" ? flate : null;
  const omradeForm = useOmradeForm(former && { key: "sted", geometry: former, navn: sted?.name }, setFlate);
  function tilFormer() {
    if (!tegning.geometri) return;
    flatehistorie.glem();
    setFlate(tegning.geometri);
  }
  function startPaNytt() {
    omradeForm.avbryt();
    setFlate(null);
    tegning.nullstill();
  }
  const kanAngre = former ? (omradeForm.tegner ? !omradeForm.tegn.tom : flatehistorie.kanAngre) : !tegning.tom;
  function angre() {
    if (!former) return tegning.angre();
    if (omradeForm.tegner) return omradeForm.tegn.angre();
    omradeForm.velg(null);
    flatehistorie.angre();
  }

  // Privatkunder bor som regel der det skal brøytes, så navn og adresse fylles inn fra kunden.
  const [fraKunde] = useState(() => (sted ? undefined : kunder.data?.find((k) => k.id === kundeId)));
  const [bor] = useState(() => (fraKunde?.kind === "privat" && fraKunde.address && !andre.some((s) => s.customer_id === fraKunde.id) ? fraKunde : undefined));
  const [navn, setNavn] = useState(sted?.name ?? bor?.name ?? "");
  const [type, setType] = useState<StedType>(sted?.kind ?? (fraKunde ? typeForKunde[fraKunde.kind] : "privat"));
  const [adresse, setAdresse] = useState(sted?.address ?? bor?.address ?? "");
  const [kunde, setKunde] = useState(sted?.customer_id ?? kundeId ?? "");
  const [radius, setRadius] = useState(String(sted?.radius_m ?? 25));
  const [notat, setNotat] = useState(sted?.note ?? "");
  const [kontakt, setKontakt] = useState(sted?.contact_name ?? "");
  const [kontaktTlf, setKontaktTlf] = useState(sted?.contact_phone ?? "");
  const [tid, setTid] = useState(sted?.plan_minutes ? String(sted.plan_minutes) : "");
  // Adressen er nok til å plassere stedet. Tegner man i kartet, er det tegningen som gjelder.
  const [adressepunkt, setAdressepunkt] = useState<[number, number] | null>(null);
  const geometri: Geometry | null = former ? former : tegning.tom && adressepunkt ? { type: "Point", coordinates: adressepunkt } : tegning.geometri;
  const ruter = useQuery(ruterQuery);
  const legg = useLeggPaRute();
  const [rute, setRute] = useState(startRute);
  const ruteValg = useMemo(
    () => (ruter.data ?? []).filter((r) => !r.archived).map((r) => ({ id: r.id, navn: r.name, detalj: [r.assignment.user_name, `${r.site_ids.length} steder`].filter(Boolean).join(" · ") })),
    [ruter.data],
  );
  const bilde = JSON.stringify([navn, type, adresse, kunde, rute, radius, notat, kontakt, kontaktTlf, tid, former ?? tegning.geometri]);
  const [forste] = useState(bilde);
  const ulagret = useUlagret(bilde !== forste);
  const [leggTilNeste, setLeggTilNeste] = useState(false);
  const [flyTil, setFlyTil] = useState<[number, number] | null>(null);

  useEffect(() => {
    if (!bor?.address) return;
    const avbryt = new AbortController();
    finnAdresse(bor.address, avbryt.signal).then(
      (t) => {
        if (!t) return;
        setAdressepunkt([t.lon, t.lat]);
        setFlyTil([t.lon, t.lat]);
      },
      () => {},
    );
    return () => avbryt.abort();
  }, [bor]);

  // Ctrl/Cmd+Z angrer siste klikk når man ikke skriver i et felt. Esc, Enter og Delete gjelder formene.
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      const iFelt = (e.target as HTMLElement).closest("input, textarea, select");
      if (!iFelt && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (kanAngre) angre();
      } else if (!iFelt && !(e.key === "Enter" && (e.target as HTMLElement).closest("button, a")) && omradeForm.tast(e.key)) {
        e.preventDefault();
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

  /** Stedet slik det står i skjemaet. */
  const skjema = (g: Geometry, punkt: number[] | null): StedInn => ({
    name: navn.trim(),
    kind: type,
    address: adresse.trim() || null,
    customer_id: kunde || null,
    radius_m: Number(radius) || null,
    contact_name: kontakt.trim() || null,
    contact_phone: kontaktTlf.trim() || null,
    note: notat.trim() || null,
    plan_minutes: Number(tid) || null,
    geometry: { ...g },
    lat: punkt ? punkt[1] : null,
    lon: punkt ? punkt[0] : null,
  });
  function delt(gammel: Sted, ny: Sted) {
    leggEtterPaRutene(queryClient, gammel.id, ny.id).catch(() => visMelding("Den nye delen kom ikke med på ruta"));
    ulagret.slipp();
    ferdig();
  }

  const lagre = useMutation({
    meta: { melding: "Stedet er lagret" },
    mutationFn: () => {
      const g = geometri as Geometry;
      const punkt = g.type === "Point" ? g.coordinates : null;
      return lagreSted(sted?.id ?? null, skjema(g, punkt));
    },
    onSuccess: (lagret) => {
      leggIListe(queryClient, "steder", lagret);
      ulagret.slipp();
      // Stedet er lagret uansett. Går det galt med ruta, står det «Ikke på rute» på kunden.
      if (rute && !sted) legg.mutate({ ruteId: rute, stedId: lagret.id });
      // «Lagre og legg til neste» beholder kunden og ruta, så flere steder hos samme kunde går raskt.
      if (leggTilNeste && !sted)
        void navigate({ to: "/steder/$id", params: { id: "ny" }, search: lagret.customer_id ? { kunde: lagret.customer_id } : {} }).then(() => nesteSted(rute));
      // Et nytt sted fører tilbake til kunden det hører til, og et endret sted til visningen.
      else if (sted) ferdig();
      else if (lagret.customer_id) navigate({ to: "/kunder/$id", params: { id: lagret.customer_id } });
      else navigate({ to: "/kunder" });
    },
  });

  const arkiver = useMutation({
    meta: { melding: sted?.archived ? "Stedet er hentet fra arkivet" : "Stedet er arkivert" },
    mutationFn: () => lagreSted(sted!.id, { ...stedInn(sted!), archived: !sted!.archived }),
    onSuccess: (lagret) => {
      leggIListe(queryClient, "steder", lagret);
      ulagret.slipp();
      if (sted!.archived) ferdig();
      else navigate({ to: "/kunder" });
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (kanLagre) lagre.mutate();
  }

  const visning = useMemo<FeatureCollection>(
    () =>
      tegning.tom && adressepunkt
        ? { type: "FeatureCollection", features: [{ type: "Feature", properties: { del: "form" }, geometry: { type: "Point", coordinates: adressepunkt } }] }
        : tegning.visning,
    [tegning.tom, tegning.visning, adressepunkt],
  );
  const flateGeo = useMemo<FeatureCollection>(
    () => ({ type: "FeatureCollection", features: former ? [{ type: "Feature", properties: {}, geometry: former }] : [] }),
    [former],
  );
  const deling = sted && former ? { sted, inn: skjema(former, null), onDelt: delt } : undefined;
  const kanLagre = navn.trim().length > 0 && !!geometri && !tegning.venter && !omradeForm.tegner;
  const aktivt = verktoyListe.find((v) => v.id === tegning.verktoy)!;

  async function avbryt() {
    if (sted) {
      if (bilde !== forste && !(await bekreft({ tekst: "Forkaste endringene?", ja: "Forkast" }))) return;
      ulagret.slipp();
      ferdig();
    } else if (kundeId) void navigate({ to: "/kunder/$id", params: { id: kundeId } });
    else void navigate({ to: "/kunder" });
  }

  return (
    <form onSubmit={onSubmit} className="flex h-full flex-col gap-4">
      {ulagret.dialog}
      <PageHeader title={sted ? `Endre ${sted.name}` : "Nytt sted"}>
        <SecondaryButton onClick={() => void avbryt()}>Avbryt</SecondaryButton>
      </PageHeader>

      <div className="flex min-h-0 flex-1 flex-wrap items-stretch gap-5">
        <div className="flex min-w-0 flex-[999_1_420px] flex-col gap-3 self-start sm:sticky sm:top-0">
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
              onClick={angre}
              disabled={!kanAngre}
              className="flex h-12 items-center gap-2 rounded-control px-3.5 font-medium hover:bg-raised disabled:opacity-40"
            >
              <Ikon navn="angre" className="text-muted" />
              Angre
            </button>
            {(former || !tegning.tom) && (
              <button
                type="button"
                onClick={startPaNytt}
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
            {!!(former || tegning.mal.lengde || tegning.mal.areal) && (
              <span className="tall ml-auto px-2 text-sm font-semibold">
                {former ? visAreal(arealAv(former)) : tegning.mal.lengde ? visMeter(tegning.mal.lengde) : visAreal(tegning.mal.areal!)}
              </span>
            )}
            {former && omradeForm.tegner === "del" ? null : former ? (
              <div className="w-full px-2 pb-1">
                <OmradeFormPanel form={omradeForm} tittel="Formen på området" deling={deling} />
              </div>
            ) : (
            <p className="w-full px-2 pb-1 text-[13px] leading-5 text-muted" aria-live="polite">
              {tegning.verktoy === "vei" && tegning.venter
                ? "Finner veien …"
                : (tegning.tom && adressepunkt
                  ? "Stedet er satt på adressen. Klikk i kartet for å flytte det, eller velg Område og tegn rundt plassen."
                  : (nesteSteg(tegning.verktoy, tegning.antall) ?? aktivt.hjelp))}
            </p>
            )}
            {!former && tegning.verktoy === "omrade" && tegning.geometri && (
              <SecondaryButton onClick={tilFormer}>Dra i hjørnene, flere former eller øyer</SecondaryButton>
            )}
            {tegning.verktoy === "vei" && tegning.folgVeien && tegning.snapperIkke && (
              <p className="w-full rounded-control bg-warn-bg px-3 py-2 text-[13px] leading-5 text-warn">
                Veisnapping er ikke satt opp på serveren ennå, så streken går rett mellom klikkene.
              </p>
            )}
          </div>
          <div className="flex h-[calc(100vh-17rem)] min-h-[400px] flex-col">
            <Kart className="flex-1" avgrens={omfang} markor={former && !omradeForm.tegner ? undefined : "crosshair"}>
              <GeoJsonLag id="andre" data={andreGeo} lag={stedLag("andre")} />
              {former ? (
                <>
                  <GeoJsonLag id="flate" data={flateGeo} lag={stedLag("flate")} />
                  <OmradeFormKart form={omradeForm} />
                </>
              ) : (
                <>
                  <GeoJsonLag id="tegning" data={visning} lag={tegneLag()} />
                  <Klikk onKlikk={(p) => tegning.klikk(p)} />
                </>
              )}
              <FlyTil mal={flyTil} />
            </Kart>
          </div>
        </div>

        <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-4 self-start rounded-card bg-surface p-5 max-md:order-first xl:max-w-md">
          {/* Deles plassen, tar det feltenes plass, så kartet ikke flytter seg mens man trykker. */}
          {omradeForm.tegner === "del" ? <OmradeFormPanel form={omradeForm} deling={deling} /> : <>
          <Adressesok
            autoFocus={!sted}
            verdi={adresse}
            onEndre={(t) => {
              setAdresse(t);
              setAdressepunkt(null);
            }}
            onVelg={(t) => {
              // Uten navn blir adressen navnet («Storgata 1»), som kan endres etterpå.
              if (!navn.trim()) setNavn(t.tekst.split(",")[0]);
              setFlyTil([t.lon, t.lat]);
              setAdressepunkt([t.lon, t.lat]);
            }}
          />
          <Field label="Navn" value={navn} onChange={(e) => setNavn(e.target.value)} required />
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
          {!sted && ruteValg.length > 0 && <Velger etikett="Rute" husk="rute" tomValg="Velg senere" plassholder="Søk rute" valg={ruteValg} verdi={rute} onVelg={setRute} />}
          <Utvid tittel="Egen kontaktperson for stedet" open={!!sted?.contact_phone}>
            <div className="flex flex-col gap-4 pt-2">
              <Field label="Navn" value={kontakt} maxLength={120} placeholder="F.eks. vaktmesteren" onChange={(e) => setKontakt(e.target.value)} />
              <Field label="Telefon" type="tel" value={kontaktTlf} required={!!kontakt.trim()} onChange={(e) => setKontaktTlf(e.target.value)} />
              <p className="text-sm text-muted">Sjåføren kan ringe rett fra appen. Er feltene tomme, brukes kontaktpersonen til kunden.</p>
            </div>
          </Utvid>
          <Utvid tittel="Notat og flere valg" open={!!sted?.note || !!sted?.plan_minutes}>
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
          </Utvid>
          <ErrorText>{lagre.error?.message ?? arkiver.error?.message}</ErrorText>
          {!geometri && <p className="text-sm text-muted">Velg adressen fra listen, eller klikk i kartet der stedet er.</p>}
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
              {sted.archived ? "Hent stedet fra arkivet" : "Arkiver stedet"}
            </button>
          )}
          </>}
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
