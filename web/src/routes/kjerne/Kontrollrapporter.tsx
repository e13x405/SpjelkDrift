// Bygg › Rapporter: kontrollrapportene for alle steder på én side. Oversikt og graf øverst, så alle rapportene i en
// tabell som kan sorteres, søkes i og filtreres. Åpne som PDF eller send videre til eieren: det eieren eller tilsynet
// spør etter, uten å måtte lete gjennom hvert bygg.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo, useState, type ReactNode } from "react";
import { dato } from "../../lib/kjerne";
import { iso, kontrollrapportPdf, kontrollrapporterQuery, lagre, send, sendtTekst, type Kontrollrapport } from "../../lib/verdi";
import { Badge, Empty, ErrorText, Laster, PageHeader, SecondaryButton, TextButton } from "../../ui";
import { Segmenter } from "../../Velger";
import { Field } from "../../ui";

type Periode = "30" | "kvartal" | "ar" | "12";
type Kolonne = "dato" | "sted" | "kunde" | "enheter" | "status";

function periode(p: Periode): [string, string] {
  const n = new Date();
  const til = iso(n);
  if (p === "30") return [iso(new Date(n.getTime() - 30 * 86_400_000)), til];
  if (p === "kvartal") return [iso(new Date(n.getFullYear(), n.getMonth() - 3, n.getDate())), til];
  if (p === "12") return [iso(new Date(n.getFullYear() - 1, n.getMonth() + 1, 1)), til];
  return [`${n.getFullYear()}-01-01`, til];
}

export function Kontrollrapporter({ utenTittel = false }: { utenTittel?: boolean }) {
  const [valg, setValg] = useState<Periode>("kvartal");
  const [fra, til] = periode(valg);
  const rapporter = useQuery({ ...kontrollrapporterQuery(fra, til), placeholderData: (f) => f });
  const [jobber, setJobber] = useState<string | null>(null);
  const [feil, setFeil] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [sok, setSok] = useState("");
  const [status, setStatus] = useState<"alle" | "avvik" | "orden">("alle");
  const [sorter, setSorter] = useState<{ kolonne: Kolonne; synkende: boolean }>({ kolonne: "dato", synkende: true });
  const liste = rapporter.data ?? [];
  const enheter = liste.reduce((s, r) => s + r.checked, 0);
  const apne = liste.reduce((s, r) => s + r.deviations, 0);
  const utenAvvik = liste.filter((r) => r.deviations === 0).length;

  const synlige = useMemo(() => {
    const q = sok.trim().toLocaleLowerCase("nb");
    const ut = liste
      .filter((r) => status === "alle" || (status === "avvik" ? r.deviations > 0 : r.deviations === 0))
      .filter((r) => !q || `${r.site_name} ${r.customer_name ?? ""}`.toLocaleLowerCase("nb").includes(q));
    const nokkel = (r: Kontrollrapport): string | number => {
      switch (sorter.kolonne) {
        case "dato": return r.started_at;
        case "sted": return r.site_name;
        case "kunde": return r.customer_name ?? "";
        case "enheter": return r.checked;
        case "status": return r.deviations;
      }
    };
    return ut.sort((a, b) => {
      const x = nokkel(a);
      const y = nokkel(b);
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "nb");
      return (sorter.synkende ? -c : c) || b.started_at.localeCompare(a.started_at);
    });
  }, [liste, sok, status, sorter]);

  const sortPa = (kolonne: Kolonne) =>
    setSorter((s) => (s.kolonne === kolonne ? { kolonne, synkende: !s.synkende } : { kolonne, synkende: kolonne === "dato" || kolonne === "enheter" || kolonne === "status" }));

  // Rapporter per måned i perioden, delt i uten og med avvik.
  const maneder = useMemo(() => {
    const start = new Date(fra);
    const slutt = new Date(til);
    const ut: { nokkel: string; navn: string; orden: number; avvik: number }[] = [];
    for (let d = new Date(start.getFullYear(), start.getMonth(), 1); d <= slutt; d.setMonth(d.getMonth() + 1))
      ut.push({ nokkel: iso(d).slice(0, 7), navn: d.toLocaleDateString("nb-NO", { month: "short" }).replace(".", ""), orden: 0, avvik: 0 });
    for (const r of liste) {
      const m = ut.find((x) => x.nokkel === r.started_at.slice(0, 7));
      if (m) r.deviations > 0 ? m.avvik++ : m.orden++;
    }
    return ut;
  }, [liste, fra, til]);
  const hoyest = Math.max(1, ...maneder.map((m) => m.orden + m.avvik));

  async function gjor(r: Kontrollrapport, hva: "pdf" | "detaljert" | "send") {
    setFeil(null);
    setInfo(null);
    setJobber(r.round_id + hva);
    try {
      const fil = await kontrollrapportPdf(r.round_id, r.site_name, r.started_at, hva === "detaljert");
      if (hva !== "send") return lagre(fil);
      const d = dato(r.started_at);
      const resultat = await send(fil, {
        til: r.customer_email,
        emne: `Kontrollrapport for ${r.site_name}, ${d}`,
        tekst: `Hei,\n\nHer er kontrollrapporten for ${r.site_name} fra ${d}. ${
          r.deviations > 0 ? `${r.deviations} ${r.deviations === 1 ? "punkt" : "punkter"} følges opp.` : "Alt var i orden."
        }\n\nMed vennlig hilsen`,
      });
      setInfo(sendtTekst(resultat, fil.navn));
    } catch (e) {
      setFeil(e instanceof Error ? e.message : "Noe gikk galt");
    } finally {
      setJobber(null);
    }
  }

  const Hode = ({ k, venstre = true, bredde, children }: { k: Kolonne; venstre?: boolean; bredde: string; children: ReactNode }) => (
    <button
      type="button"
      onClick={() => sortPa(k)}
      aria-sort={sorter.kolonne === k ? (sorter.synkende ? "descending" : "ascending") : "none"}
      className={`${bredde} flex min-h-10 items-center gap-1 text-xs font-medium hover:text-text ${venstre ? "" : "justify-end"} ${sorter.kolonne === k ? "text-text" : "text-muted"}`}
    >
      {children}
      <span aria-hidden className="w-3">{sorter.kolonne === k ? (sorter.synkende ? "↓" : "↑") : ""}</span>
    </button>
  );

  return (
    <div className="space-y-5">
      {!utenTittel && <PageHeader title="Rapporter" />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-muted">Egenkontrollen dokumentert for hvert bygg. Last ned som PDF, eller send den til eieren. Eieren ser også rapportene på kundesiden.</p>
        <Segmenter
          etikett="Periode"
          valg={[
            { verdi: "30", navn: "30 dager" },
            { verdi: "kvartal", navn: "3 måneder" },
            { verdi: "ar", navn: "I år" },
            { verdi: "12", navn: "12 måneder" },
          ]}
          verdi={valg}
          onVelg={setValg}
        />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Flis navn="Rapporter" verdi={String(liste.length)} />
        <Flis navn="Enheter kontrollert" verdi={String(enheter)} />
        <Flis navn="Uten avvik" verdi={liste.length ? `${Math.round((utenAvvik / liste.length) * 100)} %` : "–"} under={`${utenAvvik} av ${liste.length} rapporter`} />
        <Flis navn="Må følges opp" verdi={String(apne)} tone={apne > 0 ? "crit" : undefined} under={apne === 1 ? "punkt" : "punkter"} />
      </div>
      <section aria-label="Rapporter per måned" className="rounded-card bg-surface p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm">
          <h2 className="font-semibold">Rapporter per måned</h2>
          <span className="flex items-center gap-4 text-xs text-muted">
            <span className="flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-full bg-ok" />Uten avvik</span>
            <span className="flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-full bg-crit" />Med avvik</span>
          </span>
        </div>
        <div className="flex h-36 items-end gap-2">
          {maneder.map((m) => (
            <div key={m.nokkel} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${m.navn}: ${m.orden + m.avvik} rapporter, ${m.avvik} med avvik`}>
              <span className="tall text-xs text-muted">{m.orden + m.avvik || ""}</span>
              <div className="flex w-full max-w-12 flex-col-reverse overflow-hidden rounded-t-control" style={{ height: `${((m.orden + m.avvik) / hoyest) * 100}%`, minHeight: m.orden + m.avvik ? 4 : 0 }}>
                <div className="bg-ok" style={{ flexGrow: m.orden }} />
                <div className="bg-crit" style={{ flexGrow: m.avvik }} />
              </div>
              <span className="text-xs text-muted">{m.navn}</span>
            </div>
          ))}
        </div>
      </section>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-[1_1_240px]">
          <Field label="Søk" value={sok} onChange={(e) => setSok(e.target.value)} placeholder="Sted eller kunde" />
        </div>
        <Segmenter
          etikett="Vis"
          valg={[
            { verdi: "alle", navn: "Alle" },
            { verdi: "avvik", navn: "Må følges opp" },
            { verdi: "orden", navn: "I orden" },
          ]}
          verdi={status}
          onVelg={setStatus}
        />
      </div>
      <ErrorText>{feil ?? rapporter.error?.message}</ErrorText>
      {info && <p className="rounded-control bg-accent-bg px-4 py-3 text-sm">{info}</p>}
      <div className="min-h-64">
        {rapporter.isPending ? (
          <Laster />
        ) : liste.length === 0 ? (
          <Empty>Ingen kontrollrunder i perioden. Rapportene lages av seg selv når noen har gått runden i appen.</Empty>
        ) : synlige.length === 0 ? (
          <Empty>Ingen rapporter passer med søket.</Empty>
        ) : (
          <div className="overflow-hidden rounded-card border border-line">
            <div className="hidden items-center gap-x-4 border-b border-line bg-surface px-4 md:flex">
              <Hode k="dato" bredde="w-24 shrink-0">Dato</Hode>
              <Hode k="sted" bredde="min-w-0 flex-1">Sted</Hode>
              <Hode k="kunde" bredde="w-44 shrink-0">Kunde</Hode>
              <Hode k="enheter" bredde="w-24 shrink-0" venstre={false}>Enheter</Hode>
              <Hode k="status" bredde="w-40 shrink-0">Status</Hode>
              <span className="w-52 shrink-0" />
            </div>
            <ul className="divide-y divide-line">
              {synlige.map((r) => (
                <li key={r.round_id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2">
                  <span className="tall w-24 shrink-0 text-sm text-muted">{dato(r.started_at)}</span>
                  <Link to="/steder/$id" params={{ id: r.site_id }} className="min-w-0 flex-1 basis-48 truncate font-semibold hover:underline">
                    {r.site_name}
                  </Link>
                  <span className="w-44 shrink-0 truncate text-sm text-muted">{r.customer_name ?? ""}</span>
                  <span className="tall w-24 shrink-0 text-right text-sm">{r.checked}</span>
                  <span className="w-40 shrink-0">
                    {!r.finished_at ? (
                      <Badge tone="warn">Ikke avsluttet</Badge>
                    ) : r.deviations > 0 ? (
                      <Badge tone="crit">{r.deviations} må følges opp</Badge>
                    ) : (
                      <Badge tone="ok">Alt i orden</Badge>
                    )}
                  </span>
                  <span className="flex w-52 shrink-0 items-center justify-end gap-1">
                    <SecondaryButton disabled={!!jobber} onClick={() => gjor(r, "send")}>
                      {jobber === r.round_id + "send" ? "Lager …" : "Send"}
                    </SecondaryButton>
                    <TextButton disabled={!!jobber} onClick={() => gjor(r, "pdf")}>
                      PDF
                    </TextButton>
                    <TextButton disabled={!!jobber} onClick={() => gjor(r, "detaljert")} title="Med tegninger og alle enhetene med klokkeslett">
                      Detaljert
                    </TextButton>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

function Flis({ navn, verdi, under, tone }: { navn: string; verdi: string; under?: string; tone?: "crit" }) {
  return (
    <div className="flex min-h-28 flex-col rounded-card bg-surface p-4">
      <div className="text-sm text-muted">{navn}</div>
      <div className={"tall mt-1 text-3xl font-semibold " + (tone === "crit" ? "text-crit" : "")}>{verdi}</div>
      {under && <div className="mt-auto pt-2 text-xs text-muted">{under}</div>}
    </div>
  );
}
