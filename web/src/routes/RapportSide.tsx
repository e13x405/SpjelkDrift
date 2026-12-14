// Nøkkeltall for en periode: timer, turer, besøk, utførte oppgaver og avvik, per måned, sted og objekt.
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import type { Schemas } from "@spjelkdrift/api";
import { Ikon } from "../ikoner";
import { api } from "../lib/api";
import { krev } from "../lib/drift";
import { Empty, ErrorText, Field, Laster, PageHeader, SecondaryButton } from "../ui";
import { Segmenter, Valgknapper } from "../Velger";

type Tall = Schemas["Figures"];
type Mal = "hours" | "trips" | "visits" | "tasks_done" | "deviations_reported";
type Periode = "maned" | "sesong" | "ar" | "egen";

const iso = (d: Date) => d.toLocaleDateString("sv-SE");
function periode(p: Periode): [string, string] {
  const d = new Date();
  if (p === "maned") return [`${iso(d).slice(0, 7)}-01`, iso(d)];
  if (p === "ar") return [`${d.getFullYear()}-01-01`, iso(d)];
  return [`${d.getMonth() >= 9 ? d.getFullYear() : d.getFullYear() - 1}-10-01`, iso(d)];
}

const fmt = new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 1 });
const kr = new Intl.NumberFormat("nb-NO", { style: "currency", currency: "NOK", maximumFractionDigits: 0 });
const maler: { verdi: Mal; navn: string; kort: string; vis: (t: Tall) => string }[] = [
  { verdi: "hours", navn: "Timer", kort: "Timer", vis: (t) => fmt.format(t.hours) },
  { verdi: "trips", navn: "Turer", kort: "Turer", vis: (t) => String(t.trips) },
  { verdi: "visits", navn: "Besøk", kort: "Besøk", vis: (t) => String(t.visits) },
  { verdi: "tasks_done", navn: "Oppgaver", kort: "Utførte oppgaver", vis: (t) => String(t.tasks_done) },
  { verdi: "deviations_reported", navn: "Avvik", kort: "Meldte avvik", vis: (t) => String(t.deviations_reported) },
];
const manedNavn = (m: string) => {
  const [a, b] = m.split("-").map(Number);
  return new Date(a, b - 1, 1).toLocaleDateString("nb-NO", { month: "short" }).replace(".", "");
};

async function lastNedCsv(fra: string, til: string) {
  const { data, response } = await api.GET("/api/rapport/nokkeltall.csv", { params: { query: { fra, til } }, parseAs: "blob" });
  if (!response.ok || !data) throw new Error(`Kunne ikke lage filen (${response.status})`);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(data as Blob);
  a.download = `nokkeltall-${fra}-${til}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function RapportSide() {
  const [valg, setValg] = useState<Periode>("sesong");
  const [egenFra, setEgenFra] = useState(() => periode("sesong")[0]);
  const [egenTil, setEgenTil] = useState(() => iso(new Date()));
  const [fra, til] = valg === "egen" ? [egenFra, egenTil] : periode(valg);
  const gyldig = !!fra && !!til && fra <= til;
  const [mal, setMal] = useState<Mal>("hours");
  const data = useQuery({
    queryKey: ["nokkeltall", fra, til],
    queryFn: () => krev(api.GET("/api/rapport/nokkeltall", { params: { query: { fra, til } } })),
    enabled: gyldig,
    placeholderData: (forrige) => forrige,
  });
  const csv = useMutation({ mutationFn: () => lastNedCsv(fra, til) });
  const n = data.data;
  const m = maler.find((x) => x.verdi === mal)!;

  return (
    <div className="space-y-5">
      <PageHeader title="Nøkkeltall">
        <SecondaryButton onClick={() => csv.mutate()} disabled={!gyldig || csv.isPending}>
          <Ikon navn="rapport" />
          {csv.isPending ? "Lager …" : "Last ned CSV"}
        </SecondaryButton>
      </PageHeader>
      <div className="flex flex-wrap items-end gap-3">
        <Segmenter
          etikett="Periode"
          valg={[
            { verdi: "maned", navn: "Måned" },
            { verdi: "sesong", navn: "Sesong" },
            { verdi: "ar", navn: "I år" },
            { verdi: "egen", navn: "Velg" },
          ]}
          verdi={valg}
          onVelg={setValg}
        />
        {valg === "egen" && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Fra" type="date" value={egenFra} onChange={(e) => setEgenFra(e.target.value)} />
            <Field label="Til" type="date" value={egenTil} onChange={(e) => setEgenTil(e.target.value)} />
          </div>
        )}
      </div>
      <ErrorText>{(gyldig ? null : "Fra-datoen må være før til-datoen.") ?? data.error?.message ?? csv.error?.message}</ErrorText>
      {!n ? (
        data.isPending && <Laster />
      ) : (
        <>
          <div className="flex flex-wrap gap-3.5">
            <Flis navn="Timer" verdi={fmt.format(n.totals.hours)} under={`${fmt.format(n.totals.approved_hours)} godkjent`} />
            <Flis navn="Brøyteturer" verdi={String(n.totals.trips)} under={`${n.totals.visits} besøk på steder`} />
            <Flis navn="Utførte oppgaver" verdi={String(n.totals.tasks_done)} under={n.tasks_overdue ? `${n.tasks_overdue} forfalt nå` : "Ingen forfalt nå"} til="/oppgaver" />
            <Flis navn="Meldte avvik" verdi={String(n.totals.deviations_reported)} under={`${n.deviations_open} åpne nå`} til="/avvik" />
            {n.totals.labor_cost_kr != null && (
              <Flis navn="Arbeidskostnad" verdi={kr.format(n.totals.labor_cost_kr)} under="Timer × intern timepris" til="/innstillinger/bedrift" />
            )}
          </div>

          <section className="space-y-3 rounded-card border border-line bg-surface p-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h2 className="font-bold">Per måned: {m.kort.toLowerCase()}</h2>
              <Valgknapper etikett="Vis" valg={maler.map(({ verdi, navn }) => ({ verdi, navn }))} verdi={mal} onVelg={setMal} />
            </div>
            <Soyler maneder={n.months} mal={m} />
          </section>

          <Tabell
            tittel="Per sted"
            tom="Ingen steder med aktivitet i perioden."
            rader={n.sites.map((s) => ({ id: s.site_id, navn: s.site_name, detalj: s.customer_name ?? null, tall: s, apne: s.deviations_open, til: s.site_id }))}
          />
          {n.objects.length > 0 && (
            <Tabell
              tittel="Per objekt"
              tom=""
              rader={n.objects.map((o) => ({ id: o.object_id, navn: o.object_name, detalj: o.site_name, tall: o, apne: o.deviations_open, til: o.site_id }))}
            />
          )}
        </>
      )}
    </div>
  );
}

function Flis({ navn, verdi, under, til }: { navn: string; verdi: string; under: string; til?: string }) {
  const innhold = (
    <>
      <div className="text-[13px] text-muted">{navn}</div>
      <div className="tall text-[26px] font-extrabold">{verdi}</div>
      <div className="truncate text-sm text-muted">{under}</div>
    </>
  );
  const klasse = "flex min-w-36 flex-1 flex-col gap-1 rounded-card border border-line bg-surface px-4.5 py-4 sm:min-w-44";
  return til ? (
    <Link to={til} className={klasse + " hover:bg-raised"}>
      {innhold}
    </Link>
  ) : (
    <div className={klasse}>{innhold}</div>
  );
}

/** Én serie, én farge: søyler per måned med verdien over og måneden under. Hover viser tallet. */
function Soyler({ maneder, mal }: { maneder: (Tall & { month: string })[]; mal: (typeof maler)[number] }) {
  const maks = Math.max(0, ...maneder.map((x) => x[mal.verdi]));
  const rull = useRef<HTMLDivElement>(null);
  // Siste måned er mest interessant: start helt til høyre når lista er bredere enn skjermen.
  useEffect(() => {
    if (rull.current) rull.current.scrollLeft = rull.current.scrollWidth;
  }, [maneder.length]);
  if (maneder.length === 0) return <Empty>Ingen måneder i perioden.</Empty>;
  return (
    <div ref={rull} className="overflow-x-auto">
      <div role="list" aria-label={`${mal.kort} per måned`} className="flex h-48 items-end gap-0.5 border-b border-line">
        {maneder.map((x) => {
          const v = x[mal.verdi];
          const h = maks ? Math.max(v > 0 ? 2 : 0, (v / maks) * 100) : 0;
          return (
            <div
              key={x.month}
              role="listitem"
              title={`${manedNavn(x.month)} ${x.month.slice(0, 4)}: ${mal.vis(x)} ${mal.kort.toLowerCase()}`}
              className="group flex h-full min-w-11 flex-1 flex-col items-center justify-end gap-1"
            >
              <span className="tall text-xs text-muted group-hover:font-semibold group-hover:text-text">{v ? mal.vis(x) : ""}</span>
              <div className="w-full max-w-8 rounded-t-[4px] bg-action group-hover:opacity-80" style={{ height: `${h * 0.8}%` }} />
            </div>
          );
        })}
      </div>
      <div className="flex gap-0.5 pt-1">
        {maneder.map((x) => (
          <span key={x.month} className="min-w-11 flex-1 text-center text-xs text-muted">
            {manedNavn(x.month)}
          </span>
        ))}
      </div>
    </div>
  );
}

function Tabell({ tittel, tom, rader }: { tittel: string; tom: string; rader: { id: string; navn: string; detalj: string | null; tall: Tall; apne: number; til: string }[] }) {
  const sortert = rader;
  const medKost = rader.some((r) => r.tall.labor_cost_kr != null);
  return (
    <section className="space-y-2">
      <h2 className="font-bold">{tittel}</h2>
      {sortert.length === 0 ? (
        <Empty>{tom}</Empty>
      ) : (
        <div className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="text-left text-[13px] whitespace-nowrap text-muted">
                <th className="px-3 py-3 font-semibold">Navn</th>
                <th className="px-3 py-3 text-right font-semibold">Timer</th>
                <th className="px-3 py-3 text-right font-semibold">Besøk</th>
                <th className="px-3 py-3 text-right font-semibold">Oppgaver</th>
                <th className="px-3 py-3 text-right font-semibold">Avvik</th>
                <th className="px-3 py-3 text-right font-semibold">Åpne avvik</th>
                {medKost && <th className="px-3 py-3 text-right font-semibold">Kostnad</th>}
              </tr>
            </thead>
            <tbody>
              {sortert.map((r) => (
                <tr key={r.id} className="border-t border-line">
                  <td className="max-w-64 px-3 py-2.5">
                    <Link to="/steder/$id" params={{ id: r.til }} className="block truncate font-semibold hover:underline">
                      {r.navn}
                    </Link>
                    {r.detalj && <div className="truncate text-muted">{r.detalj}</div>}
                  </td>
                  <td className="tall px-3 py-2.5 text-right">{fmt.format(r.tall.hours)}</td>
                  <td className="tall px-3 py-2.5 text-right">{r.tall.visits}</td>
                  <td className="tall px-3 py-2.5 text-right">{r.tall.tasks_done}</td>
                  <td className="tall px-3 py-2.5 text-right">{r.tall.deviations_reported}</td>
                  <td className={"tall px-3 py-2.5 text-right " + (r.apne ? "font-semibold text-crit" : "")}>{r.apne}</td>
                  {medKost && <td className="tall px-3 py-2.5 text-right whitespace-nowrap">{r.tall.labor_cost_kr != null ? kr.format(r.tall.labor_cost_kr) : "–"}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
