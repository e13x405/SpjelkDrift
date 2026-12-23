// Steder og kunder: én liste over kundene med stedene sine under seg, og kartet ved siden av. Svarer på det en
// brøyteleder lurer på: hvor er det, hva er avtalt, og når ble det sist brøytet? En kunde med ett sted er én rad.
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Ikon } from "../../ikoner";
import { avgrensning, GeoJsonLag, Kart, useKartKlikk } from "../../kart/Kart";
import { klikkbareStedLag, stedLag } from "../../kart/lag";
import { useApper, useRolle } from "../../lib/apper";
import { avtaltTekst, gjeldendeAvtaler } from "../../lib/avtaler";
import { alleKunderQuery, alleStederQuery, avtalerQuery, kunderQuery, ruterQuery, stederQuery } from "../../lib/drift";
import { useSnarvei } from "../../lib/snarvei";
import { ruteTekst, sistTekst, stedTypeNavn } from "../../lib/tekst";
import type { Kunde, Sted } from "../../lib/typer";
import { kunderRoute } from "../../router";
import { Empty, ErrorText, hovedKnappKlasse, Laster, PageHeader, SecondaryButton, TextButton, Tom } from "../../ui";
import { passer, Segmenter } from "../../Velger";
import { stedGeometri, stederSomGeoJson } from "../steder/felles";
import { Steder } from "../steder/Steder";
import { StedImport } from "../steder/StedImport";
import { kundeTyper } from "./felles";
import { KundeImport } from "./KundeImport";
import { useLeggPaRute } from "./leggPaRute";

/** Én kunde med stedene som skal vises. `kunde` er null for stedene som ikke hører til noen. */
interface Gruppe {
  kunde: Kunde | null;
  /** Stedene som passer søket og filteret. */
  steder: Sted[];
  antall: number;
  avtalt: string | null;
  /** Søket eller filteret traff bare noen av stedene, så de vises med en gang. */
  apen: boolean;
}

const nyest = (steder: Sted[]) => steder.reduce<string | null>((n, s) => (s.last_done_at && (!n || s.last_done_at > n) ? s.last_done_at : n), null);

const bredt = window.matchMedia("(min-width: 64rem)");
const useBred = () =>
  useSyncExternalStore(
    (f) => {
      bredt.addEventListener("change", f);
      return () => bredt.removeEventListener("change", f);
    },
    () => bredt.matches,
  );

export function Kunder() {
  const { klar, leder } = useRolle();
  if (!klar) return <Laster rader={6} />;
  return leder ? <Kundeliste /> : <Steder />;
}

function Kundeliste() {
  const navigate = useNavigate();
  const { vis } = kunderRoute.useSearch();
  const { bygg } = useApper();
  const arkiv = vis === "arkiv";
  useSnarvei("n", () => navigate({ to: "/kunder/$id", params: { id: "ny" } }));
  const kunder = useQuery(arkiv ? alleKunderQuery : kunderQuery);
  const steder = useQuery(arkiv ? alleStederQuery : stederQuery);
  const avtaler = useQuery(avtalerQuery);
  const ruter = useQuery(ruterQuery);
  const bred = useBred();
  const [sok, setSok] = useState("");
  const [visning, setVisning] = useState<"liste" | "kart">("liste");
  const [importerer, setImporterer] = useState<"steder" | "kunder" | null>(null);
  const [utvidet, setUtvidet] = useState<ReadonlySet<string>>(new Set());
  const [pekt, setPekt] = useState<ReadonlySet<string>>(new Set());

  const aktiveRuter = useMemo(() => (ruter.data ?? []).filter((r) => !r.archived), [ruter.data]);
  const ruterPerSted = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const r of aktiveRuter) for (const id of r.site_ids) m.set(id, [...(m.get(id) ?? []), r.name]);
    return m;
  }, [aktiveRuter]);

  // Alle kundene med stedene sine, før søk og filter. Stedene uten kunde kommer sist.
  const alle = useMemo(() => {
    const perKunde = new Map<string | null, Sted[]>();
    for (const s of steder.data ?? []) perKunde.set(s.customer_id ?? null, [...(perKunde.get(s.customer_id ?? null) ?? []), s]);
    for (const liste of perKunde.values()) liste.sort((a, b) => a.name.localeCompare(b.name, "nb", { numeric: true }));
    const med = [...(kunder.data ?? [])]
      .sort((a, b) => a.name.localeCompare(b.name, "nb"))
      .map((kunde) => ({ kunde: kunde as Kunde | null, steder: perKunde.get(kunde.id) ?? [], avtalt: avtaltTekst(gjeldendeAvtaler(avtaler.data ?? [], kunde.id)) }));
    const uten = perKunde.get(null) ?? [];
    return uten.length > 0 ? [...med, { kunde: null, steder: uten, avtalt: null }] : med;
  }, [kunder.data, steder.data, avtaler.data]);

  const grupper = useMemo<Gruppe[]>(
    () =>
      alle.flatMap(({ kunde, steder: mine, avtalt }) => {
        let aktuelle = mine;
        if (arkiv) {
          // Et arkivert sted vises under kunden sin, også når kunden ikke er arkivert.
          aktuelle = kunde?.archived ? mine : mine.filter((s) => s.archived);
          if (!kunde?.archived && aktuelle.length === 0) return [];
        }
        if (vis === "uten-kunde" && kunde) return [];
        if (vis === "uten-avtale" && (!kunde || avtalt)) return [];
        if (vis === "uten-rute") {
          aktuelle = mine.filter((s) => !ruterPerSted.has(s.id));
          if (aktuelle.length === 0) return [];
        }
        const kundeTekst = kunde
          ? [kunde.name, kunde.address, kunde.customer_number, kunde.contact_name, kunde.email, kunde.phone, kunde.note, kundeTyper.find((t) => t.verdi === kunde.kind)?.navn, avtalt].filter(Boolean).join(" ")
          : "Uten kunde";
        const smalt = vis === "uten-rute" || arkiv;
        const hele = { kunde, steder: aktuelle, antall: mine.length, avtalt, apen: smalt };
        // Navn går foran: «storgata 8» skal vise det ene stedet, selv om postnummeret 2815 også har et åttetall.
        if (passer({ id: "", navn: kunde?.name ?? "Uten kunde" }, sok)) return [hele];
        const paNavn = aktuelle.filter((s) => passer({ id: s.id, navn: s.name }, sok));
        if (paNavn.length > 0) return [{ ...hele, steder: paNavn, apen: true }];
        if (passer({ id: "", navn: kundeTekst }, sok)) return [hele];
        const treff = aktuelle.filter((s) =>
          passer({ id: s.id, navn: s.name, detalj: [kundeTekst, s.address, s.contact_name, s.contact_phone, s.note, stedTypeNavn(s.kind), ...(ruterPerSted.get(s.id) ?? [])].filter(Boolean).join(" ") }, sok),
        );
        return treff.length > 0 ? [{ ...hele, steder: treff, apen: true }] : [];
      }),
    [alle, sok, vis, arkiv, ruterPerSted],
  );

  const synlige = useMemo(() => grupper.flatMap((g) => g.steder), [grupper]);
  const geojson = useMemo(() => stederSomGeoJson(synlige, pekt), [synlige, pekt]);
  // Kartet flytter seg til treffene når man søker eller filtrerer, men ikke når dataene hentes på nytt.
  const omfang = useMemo(() => avgrensning(synlige.map(stedGeometri)), [synlige]);
  const zoomTil = useMemo(() => (omfang ? { nokkel: `${sok.trim()}|${vis ?? ""}`, avgrens: omfang } : null), [omfang, sok, vis]);

  const lastet = kunder.isSuccess && steder.isSuccess;
  const antall = {
    "uten-rute": ruter.isSuccess && aktiveRuter.length > 0 ? (steder.data ?? []).filter((s) => !s.archived && !ruterPerSted.has(s.id)).length : 0,
    "uten-avtale": avtaler.isSuccess ? alle.filter((g) => g.kunde && !g.kunde.archived && !g.avtalt).length : 0,
    "uten-kunde": (steder.data ?? []).filter((s) => !s.archived && !s.customer_id).length,
  };
  const filtre = (
    [
      { verdi: "uten-rute", navn: "Ikke på rute" },
      { verdi: "uten-avtale", navn: "Mangler avtale" },
      { verdi: "uten-kunde", navn: "Uten kunde" },
    ] as const
  ).filter((f) => !arkiv && (antall[f.verdi] > 0 || vis === f.verdi));
  const tell = (n: number, en: string, flere: string) => `${n} ${n === 1 ? en : flere}`;
  const tittel = `${tell((kunder.data ?? []).length, "kunde", "kunder")} og ${tell((steder.data ?? []).length, "sted", "steder")}`;
  const settVis = (v: typeof vis) => navigate({ to: "/kunder", search: v ? { vis: v } : {}, replace: true });

  const importen =
    importerer &&
    (importerer === "steder" ? (
      <div className="space-y-2">
        <StedImport ferdig={() => setImporterer(null)} />
        <TextButton onClick={() => setImporterer("kunder")}>Har du bare en kundeliste uten steder? Importer den her</TextButton>
      </div>
    ) : (
      <KundeImport lukk={() => setImporterer(null)} />
    ));

  if (lastet && !arkiv && kunder.data.length === 0 && steder.data.length === 0)
    return (
      <div className="space-y-5">
        <PageHeader title="Steder og kunder" />
        <Tom
          ikon="kunder"
          tittel="Legg inn den første kunden"
          handling={
            <Link to="/kunder/$id" params={{ id: "ny" }} className={hovedKnappKlasse}>
              <Ikon navn="pluss" />
              Ny kunde
            </Link>
          }
          ekstra={
            <SecondaryButton onClick={() => setImporterer("steder")}>
              <Ikon navn="dokument" />
              Importer fra regneark
            </SecondaryButton>
          }
        >
          {bygg
            ? "Kunden er den som betaler. Etterpå legger du inn stedene dere har ansvar for hos kunden."
            : "Kunden er den som betaler. Etterpå legger du inn stedene dere brøyter hos kunden: en innkjørsel, en parkeringsplass eller en vei."}
        </Tom>
        {importen}
      </div>
    );

  const veksle = (id: string) =>
    setUtvidet((gammel) => {
      const ny = new Set(gammel);
      if (!ny.delete(id)) ny.add(id);
      return ny;
    });

  const kart = (
    <Kart className="min-h-[480px] flex-1" avgrens={omfang} zoomTil={zoomTil} sok={false}>
      <GeoJsonLag id="steder" data={geojson} lag={stedLag("steder")} />
      <KlikkTilSted onVelg={(id) => navigate({ to: "/steder/$id", params: { id } })} />
    </Kart>
  );

  return (
    <div className="flex flex-col gap-5 lg:h-full">
      <PageHeader title={arkiv ? "Arkivet" : lastet ? tittel : "Steder og kunder"}>
        {arkiv ? (
          <SecondaryButton onClick={() => settVis(undefined)}>Tilbake til listen</SecondaryButton>
        ) : (
          <>
            <TextButton className="max-sm:hidden" onClick={() => setImporterer(importerer ? null : "steder")}>
              Importer
            </TextButton>
            <Link
              to="/steder/$id"
              params={{ id: "ny" }}
              className="inline-flex h-14 items-center gap-2 rounded-control border border-line bg-bg px-5 font-medium hover:bg-raised"
            >
              <Ikon navn="pluss" />
              Nytt sted
            </Link>
            <Link to="/kunder/$id" params={{ id: "ny" }} className={hovedKnappKlasse}>
              <Ikon navn="pluss" />
              Ny kunde
            </Link>
          </>
        )}
      </PageHeader>
      {importen}
      <ErrorText>{kunder.error?.message ?? steder.error?.message ?? avtaler.error?.message ?? ruter.error?.message}</ErrorText>
      <div className="flex min-h-0 flex-1 gap-5">
        <section className="flex min-w-0 flex-1 flex-col lg:max-w-[44rem] lg:flex-[3_1_0]">
          <label className="relative block">
            <span className="sr-only">Søk</span>
            <Ikon navn="sok" className="absolute top-4.5 left-4 text-muted" />
            <input
              type="search"
              value={sok}
              onChange={(e) => setSok(e.target.value)}
              placeholder="Søk etter kunde, sted eller adresse"
              className="h-14 w-full rounded-control border border-line bg-bg pr-3 pl-12 text-text outline-none focus:border-text"
            />
          </label>
          {(filtre.length > 0 || !bred) && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {!bred && (
                <Segmenter
                  etikett="Visning"
                  valg={[
                    { verdi: "liste", navn: "Liste" },
                    { verdi: "kart", navn: "Kart" },
                  ]}
                  verdi={visning}
                  onVelg={setVisning}
                />
              )}
              {filtre.map((f) => (
                <button
                  key={f.verdi}
                  type="button"
                  aria-pressed={vis === f.verdi}
                  onClick={() => settVis(vis === f.verdi ? undefined : f.verdi)}
                  className={
                    "inline-flex h-12 items-center gap-2 rounded-full border px-4 text-sm " +
                    (vis === f.verdi ? "border-text bg-raised font-medium" : "border-line text-muted hover:bg-raised hover:text-text")
                  }
                >
                  {f.navn}
                  <span className="tall font-semibold text-warn">{antall[f.verdi]}</span>
                  {vis === f.verdi && <Ikon navn="fjern" />}
                </button>
              ))}
            </div>
          )}
          {!bred && visning === "kart" ? (
            <div className="mt-3 flex h-[70vh] flex-col">{kart}</div>
          ) : (
            <div className="mt-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-card bg-surface">
              <div className={"flex items-center justify-between border-b border-line px-4 py-2 text-[13px] text-muted " + (lastet && grupper.length === 0 ? "hidden" : "")}>
                <span>Kunde og avtale</span>
                <span>Sist brøytet</span>
              </div>
              <ul className={"min-h-0 divide-y divide-line overflow-y-auto " + (grupper.length > 0 ? "flex-1" : "")} onMouseLeave={() => setPekt(new Set())}>
                {grupper.map((g) => {
                  const id = g.kunde?.id ?? "uten";
                  const ett = !!g.kunde && !arkiv && g.antall === 1 && g.steder.length === 1;
                  const apen = !ett && g.steder.length > 0 && (g.apen || !g.kunde || utvidet.has(id));
                  return (
                    <li key={id}>
                      <div className="flex items-stretch hover:bg-raised" onMouseEnter={() => setPekt(new Set(g.steder.map((s) => s.id)))}>
                        <KundeRad gruppe={g} ett={ett} paRute={!ett || !ruter.isSuccess || ruterPerSted.has(g.steder[0].id)} avtalerKlare={avtaler.isSuccess} />
                        {ett ? (
                          <LeggPaRute sted={g.steder[0]} ruter={aktiveRuter} vis={vis === "uten-rute"} />
                        ) : (
                          g.kunde &&
                          !g.apen &&
                          g.steder.length > 0 && (
                            <button
                              type="button"
                              aria-expanded={apen}
                              aria-label={`${apen ? "Skjul" : "Vis"} stedene til ${g.kunde.name}`}
                              onClick={() => veksle(id)}
                              className="grid w-12 shrink-0 place-items-center text-muted hover:text-text"
                            >
                              <Ikon navn={apen ? "opp" : "ned"} />
                            </button>
                          )
                        )}
                        {(ett || g.apen || !g.kunde || g.steder.length === 0) && <span aria-hidden className={"shrink-0 " + (ett && vis === "uten-rute" ? "w-2" : "w-12")} />}
                      </div>
                      {apen && (
                        <ul className="pb-2">
                          {g.steder.map((s) => (
                            <li key={s.id} className="flex items-center hover:bg-raised" onMouseEnter={() => setPekt(new Set([s.id]))}>
                              <Link to="/steder/$id" params={{ id: s.id }} className="flex min-h-12 min-w-0 flex-1 items-center gap-3 py-1.5 pl-8">
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate">{s.name}</span>
                                  <span className="block truncate text-sm text-muted">
                                    {ruterPerSted.has(s.id) ? ruteTekst(ruterPerSted.get(s.id)!) : ruter.isSuccess && !s.archived ? "Ikke på rute" : stedTypeNavn(s.kind)}
                                  </span>
                                </span>
                                <Sist sted={s.last_done_at ?? null} />
                              </Link>
                              <LeggPaRute sted={s} ruter={aktiveRuter} vis={vis === "uten-rute"} />
                              <span aria-hidden className={"shrink-0 " + (vis === "uten-rute" ? "w-2" : "w-12")} />
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
              {!lastet && !kunder.error && !steder.error && <Laster rader={6} ramme={false} />}
              {lastet && grupper.length === 0 && (
                <Empty>{sok.trim() ? `Fant ingen kunde eller sted som passer «${sok.trim()}».` : arkiv ? "Arkivet er tomt." : "Ingenting her. Alt er i orden."}</Empty>
              )}
            </div>
          )}
          {!arkiv && (
            <TextButton className="self-start text-sm" onClick={() => settVis("arkiv")}>
              Vis arkivet
            </TextButton>
          )}
        </section>
        {bred && <div className="flex min-w-0 flex-[4_1_0]">{kart}</div>}
      </div>
    </div>
  );
}

/** Kunden på én rad. Med ett sted går raden rett til kunden, og viser stedet i samme linje. */
function KundeRad({ gruppe: { kunde, steder, antall, avtalt }, ett, paRute, avtalerKlare }: { gruppe: Gruppe; ett: boolean; paRute: boolean; avtalerKlare: boolean }) {
  if (!kunde)
    return (
      <div className="flex min-h-16 min-w-0 flex-1 flex-col justify-center py-2.5 pl-4">
        <div className="font-semibold">Uten kunde</div>
        <div className="text-sm text-muted">Åpne stedet for å velge hvem det hører til.</div>
      </div>
    );
  const deler: ReactNode[] = [];
  if (ett) {
    if (steder[0].name !== kunde.name) deler.push(steder[0].name);
    if (!paRute) deler.push(<span className="text-warn">Ikke på rute</span>);
  } else deler.push(antall === 0 ? <span className="text-warn">Ingen steder</span> : `${antall} ${antall === 1 ? "sted" : "steder"}`);
  if (avtalt) deler.push(avtalt);
  else if (avtalerKlare && !kunde.archived) deler.push(<span className="text-warn">Mangler avtale</span>);
  return (
    <Link to="/kunder/$id" params={{ id: kunde.id }} className="flex min-h-16 min-w-0 flex-1 items-center gap-3 py-2.5 pl-4">
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{kunde.name}</span>
        <span className="block truncate text-sm text-muted">
          {deler.map((d, i) => (
            <span key={i}>
              {i > 0 && " · "}
              {d}
            </span>
          ))}
        </span>
      </span>
      {antall > 0 && <Sist sted={nyest(steder)} />}
    </Link>
  );
}

export const Sist = ({ sted }: { sted: string | null }) => (
  <span className={"tall shrink-0 text-right text-sm " + (sted ? "" : "text-muted")}>{sted ? sistTekst(sted).replace(/^i/, "I") : "Ikke ennå"}</span>
);

/** Velg rute rett i listen når man går gjennom stedene som ikke er på noen. */
function LeggPaRute({ sted, ruter, vis }: { sted: Sted; ruter: { id: string; name: string }[]; vis: boolean }) {
  const legg = useLeggPaRute();
  if (!vis || ruter.length === 0) return null;
  return (
    <span className="flex shrink-0 items-center pl-3">
      <select
        aria-label={`Legg ${sted.name} på rute`}
        value=""
        disabled={legg.isPending}
        onChange={(e) => e.target.value && legg.mutate({ ruteId: e.target.value, stedId: sted.id })}
        className="h-12 w-36 rounded-control border border-line bg-bg px-2 text-sm"
      >
        <option value="">Legg på rute</option>
        {ruter.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </select>
    </span>
  );
}

export function KlikkTilSted({ onVelg }: { onVelg: (id: string) => void }) {
  useKartKlikk((e) => {
    const id = e.features?.[0]?.properties?.id;
    if (typeof id === "string") onVelg(id);
  }, klikkbareStedLag("steder"));
  return null;
}
