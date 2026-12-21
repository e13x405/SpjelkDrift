// «Dette har dere fått gjort»: hva appen har gitt lederen denne måneden, og det som er klart til å sendes.
// Tallene kommer fra det feltarbeiderne allerede har gjort, så lederen slipper å lete etter dem.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { Apper } from "../../lib/apper";
import { fakturagrunnlagQuery } from "../../lib/drift";
import { visKroner } from "../../lib/tekst";
import { iso, kontrollrapporterQuery, maaned, verdiQuery } from "../../lib/verdi";

const tall = new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 1 });
const stor = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function Verdi({ sesongdrift = false, apper }: { sesongdrift?: boolean; apper: Apper }) {
  const denne = maaned(0);
  const forrige = maaned(-1);
  const verdi = useQuery(verdiQuery(denne.fra, denne.til));
  const faktura = useQuery({ ...fakturagrunnlagQuery(forrige.fra, forrige.til), enabled: sesongdrift && apper.penger });
  const sisteMaaned = iso(new Date(Date.now() - 30 * 86_400_000));
  const rapporter = useQuery({ ...kontrollrapporterQuery(sisteMaaned, iso(new Date())), enabled: apper.bygg });

  const v = verdi.data;
  const rader: KlarRad[] = [];
  if (faktura.data && faktura.data.lines.length > 0) {
    const kunder = new Set(faktura.data.lines.map((l) => l.customer_id)).size;
    const sjekk = new Set(faktura.data.warnings).size;
    rader.push({
      til: "/fakturagrunnlag",
      navn: `Fakturagrunnlaget for ${forrige.navn} er klart`,
      under: `${visKroner(faktura.data.total_ore)} til ${kunder} ${kunder === 1 ? "kunde" : "kunder"}${sjekk ? ` · ${sjekk} å sjekke først` : ""}`,
      handling: "Gå gjennom",
    });
  }
  const antallRapporter = rapporter.data?.length ?? 0;
  if (antallRapporter > 0) {
    const apne = (rapporter.data ?? []).reduce((s, r) => s + r.deviations, 0);
    rader.push({
      til: "/kontrollrapporter",
      navn: `${antallRapporter} ${antallRapporter === 1 ? "kontrollrapport" : "kontrollrapporter"} siste 30 dager`,
      under: apne ? `${apne} ${apne === 1 ? "punkt" : "punkter"} må følges opp` : "Alt i orden. Klar til å sendes eller vises fram",
      handling: "Åpne",
    });
  }

  const fliser: { navn: string; verdi: string; under?: string }[] = v
    ? [
        ...(apper.bygg
          ? [
              { navn: "Oppgaver utført", verdi: String(v.tasks_done) },
              { navn: "Kontroller", verdi: String(v.controls_done), under: v.units_checked ? `${v.units_checked} enheter kontrollert` : undefined },
              { navn: "Avvik lukket", verdi: String(v.deviations_closed) },
            ]
          : []),
        ...(apper.penger
          ? [
              {
                navn: "Timer godkjent",
                verdi: tall.format(v.hours_approved),
                under: v.hours_waiting ? `${tall.format(v.hours_waiting)} venter på deg` : undefined,
              },
            ]
          : []),
      ]
    : [];
  const tomt = !!v && fliser.every((f) => f.verdi === "0");

  return (
    <section className="flex flex-col rounded-card bg-surface px-5 py-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-lg font-semibold">Dette har dere fått gjort</h2>
        <span className="text-sm text-muted">I {denne.navn}</span>
      </div>
      {verdi.isPending ? (
        <div className="h-28" aria-busy />
      ) : tomt ? (
        <p className="py-4 text-muted">Tallene fyller seg opp etter hvert som arbeidet blir ført i appen.</p>
      ) : (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-5 py-4">
          {fliser.map((f) => (
            <div key={f.navn} className="min-w-0">
              <dd className="tall text-3xl font-semibold tracking-tight">{f.verdi}</dd>
              <dt className="text-sm text-muted">{f.navn}</dt>
              {f.under && <div className="text-[13px] text-muted">{f.under}</div>}
            </div>
          ))}
        </dl>
      )}
      {rader.length > 0 && (
        <>
          <h3 className="mt-1 border-t border-line pt-4 text-sm font-semibold text-muted">Klart til å sende</h3>
          <ul className="divide-y divide-line">
            {rader.map((r) => (
              <li key={r.til}>
                <Link to={r.til} className="flex min-h-12 items-center justify-between gap-3 py-3 hover:bg-raised">
                  <div className="min-w-0">
                    <div className="font-semibold">{stor(r.navn)}</div>
                    <div className="text-sm text-muted">{r.under}</div>
                  </div>
                  <span className="flex min-h-12 shrink-0 items-center rounded-control border border-line px-3.5 font-semibold">{r.handling}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

interface KlarRad {
  til: string;
  navn: string;
  under: string;
  handling: string;
}
