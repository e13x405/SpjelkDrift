// Bygget på et sted: hva som finnes hvor. «Antall» er tabellen der utstyret registreres (etasjer × typer),
// «Status» viser etasjene og enhetene med historikk. Typen bestemmer sjekklisten og hvor ofte enhetene
// kontrolleres, så kontrollene følger av seg selv. «Plasser» setter enhetene på etasjens tegning, og
// «Endringer» viser det som er meldt fra runden, med «Angre».
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate } from "@tanstack/react-router";
import { useMemo, useState, type ClipboardEvent } from "react";
import { byggetQuery, endreIntervall, HENDELSE, hendelserQuery, INTERVALLER, kontrollrapport, lagreBygget, meldEndring, runderQuery, visIntervall, type Bygget as ByggetData, type Enhet } from "../../lib/bygget";
import { appeneFra } from "../../lib/apper";
import { stederQuery } from "../../lib/drift";
import { orgQuery } from "../../lib/queries";
import { useUlagret } from "../../lib/ulagret";
import { appRoute, byggetRoute } from "../../router";
import { Empty, ErrorText, Laster, PageHeader, PrimaryButton, SecondaryButton, TextButton } from "../../ui";
import { Segmenter } from "../../Velger";
import { StedFaner } from "./StedFaner";
import { EtasjeTegning, Endringer, Plasser, statusFarge } from "./ByggTegning";

type Visning = "status" | "plasser" | "antall" | "endringer";

/** Siden hører til appen Bygg. Uten den går gamle lenker til stedet i stedet. */
export function Bygget() {
  const { id } = byggetRoute.useParams();
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  if (!org.data) return org.isPending ? <Laster rader={5} /> : <ErrorText>{org.error?.message}</ErrorText>;
  if (!appeneFra(org.data.modules).bygg) return <Navigate to="/steder/$id" params={{ id }} replace />;
  return <ByggetSide id={id} />;
}

function ByggetSide({ id }: { id: string }) {
  const steder = useQuery(stederQuery);
  const sted = steder.data?.find((s) => s.id === id);
  const bygget = useQuery(byggetQuery(id));
  const [visning, setVisning] = useState<Visning | null>(null);
  const valgt: Visning = visning ?? (bygget.data && bygget.data.total > 0 ? "status" : "antall");

  return (
    <div className="space-y-5">
      <PageHeader
        over={
          <Link to="/steder/$id" params={{ id }} className="hover:underline">
            {sted?.name ?? "Stedet"}
          </Link>
        }
        title="Bygget"
      >
        <Segmenter
          etikett="Visning"
          valg={[
            { verdi: "status", navn: "Status" },
            { verdi: "plasser", navn: "Plasser" },
            { verdi: "antall", navn: "Antall" },
            { verdi: "endringer", navn: "Endringer" },
          ]}
          verdi={valgt}
          onVelg={setVisning}
        />
      </PageHeader>
      <StedFaner stedId={id} aktiv="bygget" />
      <ErrorText>{bygget.error?.message}</ErrorText>
      {!bygget.data ? (
        <Laster rader={5} />
      ) : valgt === "antall" ? (
        <Antall key={bygget.dataUpdatedAt} stedId={id} bygget={bygget.data} ferdig={() => setVisning("status")} />
      ) : valgt === "plasser" ? (
        <Plasser bygget={bygget.data} />
      ) : valgt === "endringer" ? (
        <Endringer stedId={id} />
      ) : (
        <>
          <Status bygget={bygget.data} tilAntall={() => setVisning("antall")} />
          <Rapporter stedId={id} stedNavn={sted?.name ?? "stedet"} />
        </>
      )}
    </div>
  );
}

// ---------- Antall ----------

type Kolonne = { nokkel: string; navn: string; typeId?: string; bibliotek?: string };
type Rad = { id?: string; navn: string; antall: Record<string, string> };

function Antall({ stedId, bygget, ferdig }: { stedId: string; bygget: ByggetData; ferdig: () => void }) {
  const qc = useQueryClient();
  const kolonner: Kolonne[] = useMemo(
    () => [
      ...bygget.types.map((t) => ({ nokkel: t.id, navn: t.equipment_type, typeId: t.id })),
      ...bygget.suggestions.map((s) => ({ nokkel: `bib:${s.key}`, navn: s.equipment_type, bibliotek: s.key })),
    ],
    [bygget],
  );
  const start: Rad[] = bygget.floors.length
    ? bygget.floors.map((f) => ({
        id: f.id,
        navn: f.name,
        antall: Object.fromEntries(f.counts.map((c) => [c.type_id, c.count ? String(c.count) : ""])),
      }))
    : [{ navn: "1. etg.", antall: {} }];
  const [rader, setRader] = useState<Rad[]>(start);
  const [forste] = useState(() => JSON.stringify(start));
  const ulagret = useUlagret(JSON.stringify(rader) !== forste);

  const tall = (r: Rad, k: string) => Math.max(0, Math.min(500, parseInt(r.antall[k] || "0", 10) || 0));
  const sumKolonne = (k: string) => rader.reduce((s, r) => s + tall(r, k), 0);
  const sumRad = (r: Rad) => kolonner.reduce((s, k) => s + tall(r, k.nokkel), 0);
  const total = rader.reduce((s, r) => s + sumRad(r), 0);

  const settAntall = (i: number, k: string, v: string) =>
    setRader((rs) => rs.map((r, j) => (j === i ? { ...r, antall: { ...r.antall, [k]: v.replace(/\D/g, "").slice(0, 3) } } : r)));
  const settNavn = (i: number, navn: string) => setRader((rs) => rs.map((r, j) => (j === i ? { ...r, navn } : r)));

  /** Ny etasje med samme antall som den forrige («som 2. etg.»), og et navn som følger rekken. */
  function nyEtasje() {
    setRader((rs) => {
      const forrige = rs[rs.length - 1];
      const n = rs.length + 1;
      const m = forrige?.navn.match(/^(\d+)\.\s*(.*)$/);
      const navn = m ? `${Number(m[1]) + 1}. ${m[2]}` : `${n}. etg.`;
      return [...rs, { navn, antall: { ...(forrige?.antall ?? {}) } }];
    });
  }

  /** Lim inn en blokk fra Excel (tabulator og linjeskift) fra ruten man står i. */
  function limInn(e: ClipboardEvent<HTMLInputElement>, rad: number, kol: number) {
    const tekst = e.clipboardData.getData("text");
    if (!/[\t\n]/.test(tekst)) return;
    e.preventDefault();
    const linjer = tekst.replace(/\r/g, "").split("\n").filter((l) => l.trim() !== "");
    setRader((rs) => {
      const ny = rs.map((r) => ({ ...r, antall: { ...r.antall } }));
      linjer.forEach((linje, i) => {
        const celler = linje.split("\t");
        // Første celle er etasjenavnet hvis den ikke er et tall og vi limer inn fra første kolonne.
        const harNavn = kol === 0 && celler.length > 1 && !/^\s*\d*\s*$/.test(celler[0]);
        const verdier = harNavn ? celler.slice(1) : celler;
        const r = rad + i;
        while (ny.length <= r) ny.push({ navn: `${ny.length + 1}. etg.`, antall: {} });
        if (harNavn) ny[r].navn = celler[0].trim();
        verdier.forEach((v, j) => {
          const k = kolonner[kol + j];
          if (k) ny[r].antall[k.nokkel] = v.replace(/\D/g, "").slice(0, 3);
        });
      });
      return ny;
    });
  }

  const lagre = useMutation({
    mutationFn: () =>
      lagreBygget(stedId, {
        floors: rader
          .filter((r) => r.navn.trim())
          .map((r) => ({
            id: r.id ?? null,
            name: r.navn.trim(),
            counts: kolonner.map((k) => ({ type_id: k.typeId ?? null, library_key: k.bibliotek ?? null, count: tall(r, k.nokkel) })),
          })),
      }),
    meta: { melding: "Bygget er lagret" },
    onSuccess: (b) => {
      ulagret.slipp();
      qc.setQueryData(byggetQuery(stedId).queryKey, b);
      void qc.invalidateQueries({ queryKey: ["objekter"] });
      void qc.invalidateQueries({ queryKey: ["sjekklister"] });
      ferdig();
    },
  });
  const intervall = useMutation({
    mutationFn: ({ id, m }: { id: string; m: number }) => endreIntervall(id, m),
    meta: { melding: "Intervallet er endret" },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["bygget", stedId] }),
  });

  if (kolonner.length === 0) {
    return (
      <Empty>
        Ingen typer utstyr ennå. Lag en sjekkliste for typen under{" "}
        <Link to="/sjekklister" className="text-link underline">
          Sjekklister
        </Link>
        , eller slå på modulen Brannvern for ferdige typer.
      </Empty>
    );
  }

  const grid = { gridTemplateColumns: `minmax(110px,1.3fr) repeat(${kolonner.length}, minmax(64px,1fr)) 52px` };
  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold">Hva finnes hvor</h2>
          <span className="text-sm text-muted">Skriv antall. Tab hopper til neste rute. Lim inn rett fra Excel.</span>
        </div>
        <div className="overflow-x-auto rounded-card bg-surface px-4 pb-3 pt-2">
          <div className="min-w-[520px]">
            <div className="grid items-center gap-2 py-2 text-[13px] text-muted" style={grid}>
              <span>Etasje</span>
              {kolonner.map((k) => (
                <span key={k.nokkel} className="truncate text-center" title={k.bibliotek ? "Ferdig type, tas i bruk når du lagrer" : undefined}>
                  {k.navn}
                </span>
              ))}
              <span className="text-right">Sum</span>
            </div>
            {rader.map((r, i) => (
              <div key={i} className="grid items-center gap-2 py-1" style={grid}>
                <input
                  aria-label="Etasje"
                  value={r.navn}
                  onChange={(e) => settNavn(i, e.target.value)}
                  className="h-12 min-w-0 rounded-control border border-transparent bg-transparent px-2 text-[15px] outline-none hover:border-line focus:border-text focus:bg-bg"
                />
                {kolonner.map((k, j) => (
                  <input
                    key={k.nokkel}
                    aria-label={`${k.navn}, ${r.navn}`}
                    inputMode="numeric"
                    value={r.antall[k.nokkel] ?? ""}
                    placeholder="0"
                    onChange={(e) => settAntall(i, k.nokkel, e.target.value)}
                    onPaste={(e) => limInn(e, i, j)}
                    className="tall h-12 min-w-0 rounded-control border border-line bg-bg text-center text-base outline-none placeholder:text-muted focus:border-text"
                  />
                ))}
                <span className="tall text-right text-sm text-muted">{sumRad(r)}</span>
              </div>
            ))}
            <div className="mt-1.5 grid items-center gap-2 border-t border-line pt-2.5 font-semibold" style={grid}>
              <span className="px-2">Sum</span>
              {kolonner.map((k) => (
                <span key={k.nokkel} className="tall text-center">
                  {sumKolonne(k.nokkel)}
                </span>
              ))}
              <span className="tall text-right">{total}</span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-1">
          <TextButton onClick={nyEtasje}>+ Etasje{rader.length ? ` (som ${rader[rader.length - 1].navn || "forrige"})` : ""}</TextButton>
          {rader.length > 1 && sumRad(rader[rader.length - 1]) === 0 && (
            <TextButton onClick={() => setRader((rs) => rs.slice(0, -1))}>Fjern siste etasje</TextButton>
          )}
        </div>
      </div>

      <aside className="space-y-3">
        <h2 className="text-lg font-semibold">Kontroller som følger med</h2>
        <div className="divide-y divide-line overflow-hidden rounded-card bg-surface">
          {kolonner.map((k) => {
            const type = bygget.types.find((t) => t.id === k.typeId);
            return (
              <div key={k.nokkel} className="flex min-h-15 items-center gap-3 px-4 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium" title={type?.name ?? bygget.suggestions.find((s) => s.key === k.bibliotek)?.name}>
                    {k.navn}
                  </div>
                  <div className="text-[13px] text-muted">
                    {sumKolonne(k.nokkel)} stk{type ? ` · ${type.items.length} punkter` : " · ferdig liste"}
                  </div>
                </div>
                {type ? (
                  <select
                    aria-label={`Hvor ofte, ${k.navn}`}
                    value={type.interval_months}
                    onChange={(e) => intervall.mutate({ id: type.id, m: Number(e.target.value) })}
                    className="h-12 rounded-control border border-line bg-bg px-2 text-sm"
                  >
                    {INTERVALLER.map((m) => (
                      <option key={m} value={m}>
                        {visIntervall(m)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-sm text-muted">Hvert kvartal</span>
                )}
              </div>
            );
          })}
        </div>
        <p className="text-[13px] leading-5 text-muted">
          Kvartalsvis er standard. Velg et annet intervall per type. Sjekklisten til en type endrer du under Sjekklister.
        </p>
        <ErrorText>{lagre.error?.message ?? intervall.error?.message}</ErrorText>
        <PrimaryButton disabled={lagre.isPending || rader.some((r) => !r.navn.trim())} onClick={() => lagre.mutate()}>
          {lagre.isPending ? "Lagrer …" : `Lagre ${total} enheter`}
        </PrimaryButton>
      </aside>
    </div>
  );
}

// ---------- Status ----------

function Status({ bygget, tilAntall }: { bygget: ByggetData; tilAntall: () => void }) {
  const [etasje, setEtasje] = useState<string | null>(bygget.floors[0]?.id ?? null);
  const [enhetId, setEnhetId] = useState<string | null>(null);
  const typeNavn = useMemo(() => new Map(bygget.types.map((t) => [t.id, t.equipment_type])), [bygget.types]);
  if (bygget.total === 0) {
    return (
      <div className="space-y-3 rounded-card bg-surface p-6">
        <p>Ingen utstyr registrert ennå.</p>
        <SecondaryButton onClick={tilAntall}>Skriv antall per etasje</SecondaryButton>
      </div>
    );
  }
  const valgtEtasje = bygget.floors.find((f) => f.id === etasje) ?? bygget.floors[0];
  const enheter = bygget.units.filter((u) => u.floor_id === valgtEtasje?.id);
  const perType = bygget.types
    .map((t) => ({ type: t, enheter: enheter.filter((u) => u.type_id === t.id) }))
    .filter((g) => g.enheter.length > 0);
  const enhet = bygget.units.find((u) => u.id === enhetId) ?? null;

  return (
    <div className="flex flex-wrap items-start gap-5">
      <aside className="flex-[1_1_200px] space-y-2 lg:max-w-[220px]">
        <div className="flex items-baseline justify-between">
          <h2 className="font-semibold">Etasjer</h2>
          <span className="text-[13px] text-muted">{bygget.total} enheter</span>
        </div>
        {bygget.floors.map((f) => {
          const pa = f.id === valgtEtasje?.id;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                setEtasje(f.id);
                setEnhetId(null);
              }}
              className={"flex min-h-12 w-full items-center justify-between rounded-control px-3.5 py-2.5 text-left " + (pa ? "bg-accent-bg font-semibold" : "bg-surface hover:bg-raised")}
            >
              <span>{f.name}</span>
              <span className="tall text-[13px] font-normal text-muted">{f.total}</span>
            </button>
          );
        })}
      </aside>

      <div className="min-w-0 flex-[999_1_420px] space-y-4">
        {valgtEtasje?.drawing && (
          <EtasjeTegning
            etasje={{ ...valgtEtasje, drawing: valgtEtasje.drawing }}
            enheter={enheter}
            tone={(u) => (u.id === enhetId ? "valgt" : statusFarge(u))}
            velg={setEnhetId}
          />
        )}
        {perType.length === 0 && <Empty>Ingen utstyr i denne etasjen.</Empty>}
        {perType.map(({ type, enheter }) => (
          <section key={type.id} className="space-y-2">
            <h3 className="text-sm text-muted">
              {type.equipment_type} · {enheter.length} · {visIntervall(type.interval_months).toLocaleLowerCase("nb")}
            </h3>
            <div className="flex flex-wrap gap-2">
              {enheter.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => setEnhetId(u.id)}
                  className={
                    "inline-flex min-h-12 items-center gap-2 rounded-control border px-3.5 text-[15px] " +
                    (u.id === enhetId ? "border-link bg-accent-bg text-link" : "border-line bg-bg hover:bg-raised")
                  }
                >
                  <span
                    aria-hidden
                    className={
                      "h-2.5 w-2.5 rounded-full border-2 " +
                      (statusFarge(u) === "ok" ? "border-ok bg-ok" : statusFarge(u) === "avvik" ? "border-crit bg-crit" : "border-muted")
                    }
                  />
                  {u.asset_code && <span className="tall font-mono text-[13px] font-semibold">{u.asset_code}</span>}
                  {u.name}
                </button>
              ))}
            </div>
          </section>
        ))}
        <p className="text-[13px] text-muted">
          Enhetene står i rekkefølgen i runden. Grønn: i orden ved siste kontroll. Rød: avvik. Hul: ikke kontrollert ennå. Kontrollen gjør du i appen: Nå › Kontroll av utstyret.
        </p>
      </div>

      <aside className="flex-[1_1_260px] lg:max-w-xs">
        {enhet ? (
          <EnhetPanel key={enhet.id} enhet={enhet} type={typeNavn.get(enhet.type_id ?? "") ?? ""} etasje={valgtEtasje?.name ?? ""} stedId={bygget.site_id} />
        ) : (
          <p className="rounded-card bg-surface p-4 text-sm text-muted">Velg en enhet for å se historikken.</p>
        )}
      </aside>
    </div>
  );
}

const dato = (s: string) => new Date(s).toLocaleDateString("nb-NO", { day: "numeric", month: "short", year: "numeric" });

function EnhetPanel({ enhet, type, etasje, stedId }: { enhet: Enhet; type: string; etasje: string; stedId: string }) {
  const qc = useQueryClient();
  const historikk = useQuery(hendelserQuery(enhet.id));
  const fjern = useMutation({
    mutationFn: () => meldEndring(enhet.id, "fjernet", "Fjernet fra web"),
    meta: { melding: `${enhet.name} er fjernet` },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["bygget", stedId] });
      void qc.invalidateQueries({ queryKey: ["enhet-hendelser", enhet.id] });
    },
  });
  return (
    <div className="space-y-3">
      <div>
        <div className="text-[13px] text-muted">Valgt enhet</div>
        <h2 className="text-lg font-semibold">
          {enhet.asset_code && <span className="tall mr-2 font-mono text-link">{enhet.asset_code}</span>}
          {enhet.name}
        </h2>
        <div className="text-sm text-muted">
          {etasje}
          {type ? ` · ${type}` : ""}
        </div>
      </div>
      <div className="space-y-0.5 text-sm">
        <div>
          {enhet.last_checked_at
            ? `Sist kontrollert ${dato(enhet.last_checked_at)}: ${enhet.last_ok ? "i orden" : "avvik"}`
            : "Ikke kontrollert ennå"}
        </div>
        {enhet.open_deviations > 0 && <div className="text-crit">{enhet.open_deviations} åpne avvik</div>}
        <div className="text-muted">Neste kontroll: {enhet.next_due ? dato(enhet.next_due) : "nå"}</div>
      </div>
      <div className="space-y-1.5 text-sm">
        <div className="font-semibold">Historikk</div>
        <ErrorText>{historikk.error?.message ?? fjern.error?.message}</ErrorText>
        {(historikk.data ?? []).map((h) => (
          <div key={h.id} className="text-muted">
            {new Date(h.created_at).toLocaleDateString("nb-NO", { day: "numeric", month: "short", year: "numeric" })} · {HENDELSE[h.kind]}
            {h.created_by_name ? `, ${h.created_by_name}` : ""}
            {h.note ? ` · ${h.note}` : ""}
          </div>
        ))}
      </div>
      <TextButton disabled={fjern.isPending} onClick={() => fjern.mutate()}>
        Fjern enheten
      </TextButton>
    </div>
  );
}

/** Rundene på stedet med kontrollrapporten som PDF. Det eieren viser fram ved tilsyn. */
function Rapporter({ stedId, stedNavn }: { stedId: string; stedNavn: string }) {
  const runder = useQuery(runderQuery(stedId));
  const [feil, setFeil] = useState<string | null>(null);
  if (!runder.data?.length) return null;
  return (
    <section className="space-y-2 border-t border-line pt-5">
      <h2 className="font-semibold">Kontrollrapporter</h2>
      <p className="text-sm text-muted">Egenkontrollen dokumentert etter forskrift om brannforebygging § 10. Eieren ser dem også på kundesiden.</p>
      <ErrorText>{feil}</ErrorText>
      <ul className="divide-y divide-line rounded-card border border-line">
        {runder.data.slice(0, 12).map((r) => (
          <li key={r.id} className="flex items-center">
            <button
              type="button"
              onClick={() => {
                setFeil(null);
                kontrollrapport(r.id, stedNavn, r.started_at).catch((e: Error) => setFeil(e.message));
              }}
              className="flex min-h-12 min-w-0 flex-1 items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-raised"
            >
              <span>
                {dato(r.started_at)}
                {!r.finished_at && <span className="text-muted"> · ikke avsluttet</span>}
              </span>
              <span className="tall text-[13px] text-muted">
                {r.checked} kontrollert
                {r.deviations > 0 && <span className="text-crit"> · {r.deviations} må følges opp</span>}
                <span className="ml-3 text-link">PDF</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setFeil(null);
                kontrollrapport(r.id, stedNavn, r.started_at, true).catch((e: Error) => setFeil(e.message));
              }}
              className="min-h-12 shrink-0 px-4 text-[13px] text-link hover:bg-raised"
              title="Med tegninger og alle enhetene med klokkeslett"
            >
              Detaljert
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
