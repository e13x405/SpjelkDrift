// Listen på Ruter-siden, delt etter hva lederen må gjøre noe med: uten sjåfør først, så de som kjøres nå, så resten.
import { Link } from "@tanstack/react-router";
import { Ikon } from "../../ikoner";
import { sistTekst } from "../../lib/tekst";
import type { Stedkart } from "../../lib/rute";
import type { LiveTur, Rute } from "../../lib/typer";
import { Profilbilde } from "../../Profilbilde";
import { hovedKnappKlasse, PageHeader } from "../../ui";
import { passer } from "../../Velger";
import { SlettedeRuter } from "./SlettedeRuter";

const SOK_FRA = 6;

export const NyRute = () => (
  <Link to="/ruter/$id" params={{ id: "ny" }} className={hovedKnappKlasse}>
    <Ikon navn="pluss" />
    Ny rute
  </Link>
);

export function RuteListe({
  ruter,
  steder,
  ute,
  sist,
  turerKlare,
  antallUten,
  leder,
  sok,
  setSok,
  pekt,
  onPek,
  onVelg,
  onUten,
}: {
  ruter: Rute[];
  steder: Stedkart;
  ute: ReadonlyMap<string, LiveTur>;
  sist: ReadonlyMap<string, string>;
  turerKlare: boolean;
  antallUten: number;
  leder: boolean;
  sok: string;
  setSok: (s: string) => void;
  pekt: string | null;
  onPek: (id: string | null) => void;
  onVelg: (id: string) => void;
  onUten: () => void;
}) {
  const q = sok.trim();
  // Søket finner ruta også når man bare vet navnet på stedet, kunden eller sjåføren.
  const treff = ruter.flatMap((r): { r: Rute; sted?: string }[] => {
    if (!q) return [{ r }];
    const kjorer = (r.assignment_for_date ?? r.assignment).user_name;
    if (passer({ id: r.id, navn: r.name, detalj: kjorer ?? undefined }, q)) return [{ r }];
    const sted = r.site_ids.map((id) => steder.get(id)).find((s) => s && passer({ id: s.id, navn: s.name, detalj: [s.customer_name, s.address].filter(Boolean).join(" ") }, q));
    return sted ? [{ r, sted: sted.name }] : [];
  });
  const utenSjafor = (r: Rute) => !ute.has(r.id) && r.site_ids.length > 0 && !(r.assignment_for_date ?? r.assignment).user_id;
  const grupper = [
    { navn: "Mangler sjåfør i dag", rader: treff.filter((t) => utenSjafor(t.r)) },
    { navn: "Kjøres nå", rader: treff.filter((t) => ute.has(t.r.id)) },
    { navn: "Klare", rader: treff.filter((t) => !utenSjafor(t.r) && !ute.has(t.r.id)) },
  ].filter((g) => g.rader.length > 0);

  return (
    <div className="space-y-5">
      <PageHeader title={`${ruter.length} ${ruter.length === 1 ? "rute" : "ruter"}`}>{leder && <NyRute />}</PageHeader>
      {leder && (
        <Link to="/ruter/$id/tegn" params={{ id: "ny" }} className="-mt-3 flex min-h-12 items-center justify-end px-2 text-sm font-medium text-link hover:underline">
          Lag rute i den nye rutetegneren
        </Link>
      )}
      {ruter.length >= SOK_FRA && (
        <label className="relative block">
          <span className="sr-only">Søk etter rute, sted eller sjåfør</span>
          <Ikon navn="sok" className="pointer-events-none absolute top-3.5 left-3 text-muted" />
          <input
            type="search"
            value={sok}
            onChange={(e) => setSok(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && treff[0] && onVelg(treff[0].r.id)}
            placeholder="Søk rute, sted eller sjåfør"
            className="h-12 w-full rounded-control border border-line bg-bg pr-3 pl-10 outline-none placeholder:text-muted focus:border-text"
          />
        </label>
      )}
      {antallUten > 0 && !q && (
        <button type="button" onClick={onUten} className="flex min-h-14 w-full items-center gap-3 rounded-card bg-warn-bg px-4 py-2.5 text-left">
          <Ikon navn="punkt" className="shrink-0 text-warn" />
          <span className="min-w-0 flex-1 font-semibold">
            {antallUten} {antallUten === 1 ? "sted står" : "steder står"} ikke på noen rute
          </span>
          <Ikon navn="neste" className="shrink-0 text-muted" />
        </button>
      )}
      {grupper.map((g) => (
        <section key={g.navn} className="space-y-2">
          {(grupper.length > 1 || g.navn !== "Klare") && <h2 className="px-4 text-sm font-semibold text-muted">{g.navn}</h2>}
          <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
            {g.rader.map(({ r, sted }) => (
              <li key={r.id}>
                <Rad rute={r} leder={leder} sted={sted} tur={ute.get(r.id)} sist={sist.get(r.id)} turerKlare={turerKlare} pekt={pekt === r.id} onPek={onPek} onVelg={onVelg} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {q && treff.length === 0 && <p className="px-4 text-muted">Ingen ruter med «{q}».</p>}
      {leder && !q && <SlettedeRuter />}
    </div>
  );
}

function Rad({
  rute: r,
  leder,
  sted,
  tur,
  sist,
  turerKlare,
  pekt,
  onPek,
  onVelg,
}: {
  rute: Rute;
  leder: boolean;
  sted?: string;
  tur?: LiveTur;
  sist?: string;
  turerKlare: boolean;
  pekt: boolean;
  onPek: (id: string | null) => void;
  onVelg: (id: string) => void;
}) {
  const idag = r.assignment_for_date ?? r.assignment;
  const navn = tur?.user_name ?? idag.user_name;
  const byttet = !tur && idag.user_id !== r.assignment.user_id;
  return (
    <button
      type="button"
      onClick={() => onVelg(r.id)}
      onMouseEnter={() => onPek(r.id)}
      onMouseLeave={() => onPek(null)}
      onFocus={() => onPek(r.id)}
      onBlur={() => onPek(null)}
      className={"block w-full px-4 py-3 text-left " + (pekt ? "bg-raised" : "")}
    >
      <span className="flex min-h-11 items-center gap-3">
        {navn ? (
          <Profilbilde brukerId={tur?.user_id ?? idag.user_id ?? undefined} navn={navn} className="size-10 bg-line text-sm" />
        ) : (
          <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full border-2 border-dashed border-crit text-crit">
            ?
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{r.name}</span>
          <span className={"block truncate text-sm " + (navn ? "text-muted" : "text-crit")}>
            {sted ? `Har ${sted}` : `${navn ?? (leder ? "Velg sjåfør" : "Ingen sjåfør")}${byttet && navn ? ", bare i dag" : ""}`}
          </span>
        </span>
        <span className="tall shrink-0 text-right text-sm text-muted">
          <span className="block">
            {tur && tur.total > 0 ? `${tur.done + tur.skipped} av ${tur.total}` : r.site_ids.length === 0 ? "Tom" : `${r.site_ids.length} ${r.site_ids.length === 1 ? "sted" : "steder"}`}
          </span>
          {!tur && turerKlare && <span className="block">{sist ? sistTekst(sist) : "ikke kjørt"}</span>}
        </span>
      </span>
      {tur && tur.total > 0 && <Framdrift tur={tur} />}
    </button>
  );
}

export function Framdrift({ tur }: { tur: LiveTur }) {
  const andel = Math.round(((tur.done + tur.skipped) / tur.total) * 100);
  return (
    <span className="mt-2.5 block h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-label="Steder kjørt" aria-valuenow={andel} aria-valuemin={0} aria-valuemax={100}>
      <span className="block h-full rounded-full bg-ok" style={{ width: `${andel}%` }} />
    </span>
  );
}
