import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Ikon } from "../../ikoner";
import { useMemo } from "react";
import { useMutation } from "@tanstack/react-query";
import { ruterQuery, stederQuery, turloggQuery } from "../../lib/drift";
import { Empty, ErrorText, Laster, PageHeader } from "../../ui";
import { iDag, lastNed, sesongStart } from "./RodeRapport";
import { klokke, visMinutter } from "../../lib/tekst";
import { lengdeM, visMeter } from "../../lib/geo";
import type { Rute, TurOppsummering } from "../../lib/typer";
import { useSnarvei } from "../../lib/snarvei";

export function Ruter() {
  const tilNy = useNavigate();
  useSnarvei("n", () => tilNy({ to: "/ruter/$id", params: { id: "ny" } }));
  const ruter = useQuery(ruterQuery);
  const steder = useQuery(stederQuery);
  const aktive = (ruter.data ?? []).filter((r) => !r.archived);
  // Turene denne sesongen, for «siste tur» og antall per rute.
  const fra = sesongStart();
  const til = iDag();
  const turer = useQuery(turloggQuery(fra, til, "", ""));
  const perRute = useMemo(() => {
    const m = new Map<string, TurOppsummering[]>();
    for (const t of turer.data ?? []) if (t.route_id) m.set(t.route_id, [...(m.get(t.route_id) ?? []), t]);
    for (const l of m.values()) l.sort((a, b) => b.started_at.localeCompare(a.started_at));
    return m;
  }, [turer.data]);
  const rapport = useMutation({ mutationFn: (r: { id: string; name: string }) => lastNed(r.id, r.name, fra, til) });

  return (
    <div className="max-w-4xl space-y-5">
      <PageHeader title="Ruter">
        <Link
          to="/ruter/$id"
          params={{ id: "ny" }}
          className="inline-flex h-14 items-center gap-2 rounded-control bg-action px-5 font-semibold text-on-action"
        >
          <Ikon navn="pluss" />
          Ny rute
        </Link>
      </PageHeader>
      <p className="text-muted">En rute er stedene en sjåfør tar i fast rekkefølge. Sjåføren velger rute når turen startes.</p>
      <ErrorText>{ruter.error?.message ?? rapport.error?.message}</ErrorText>
      <section className="rounded-card bg-surface">
        <ul className="divide-y divide-line">
          {aktive.map((r) => {
            const navn = r.site_ids
              .map((id) => steder.data?.find((s) => s.id === id)?.name)
              .filter(Boolean)
              .slice(0, 4);
            const lopt = perRute.get(r.id) ?? [];
            const siste = lopt[0];
            return (
              <li key={r.id} className="flex items-stretch">
                <Link to="/ruter/$id" params={{ id: r.id }} className="flex min-h-20 min-w-0 flex-1 items-center gap-3 px-4 py-3 hover:bg-raised">
                  <Ikon navn="rute" className="text-muted" />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">{r.name}</div>
                    {(r.assignment.user_name || r.assignment.equipment_name) && (
                      <div className="truncate text-sm font-semibold text-muted">
                        {[r.assignment.user_name, r.assignment.equipment_name].filter(Boolean).join(" · ")}
                        {r.nights.some((n) => n.date === iDag()) && " · byttet i dag"}
                      </div>
                    )}
                    <div className="truncate text-sm text-muted">
                      {r.site_ids.length} steder{r.estimate.sites_with_time > 0 && ` · ca. ${visMinutter(r.estimate.minutes)}${r.estimate.sites_with_time < r.estimate.sites_total ? ` (${r.estimate.sites_with_time} av ${r.estimate.sites_total} har tid)` : ""}`}{lengdeVeier(r) > 0 && ` · ${visMeter(Math.round(lengdeVeier(r)))} vei`}{navn.length > 0 && ` · ${navn.join(", ")}${r.site_ids.length > 4 ? " …" : ""}`}
                    </div>
                    <div className="tall text-sm text-muted">
                      {siste
                        ? `Sist kjørt ${new Date(siste.started_at).toLocaleDateString("nb-NO", { day: "numeric", month: "short" })} kl. ${klokke(siste.started_at)} av ${siste.user_name} · ${siste.visited}/${siste.total} steder`
                        : turer.isSuccess
                          ? "Ikke kjørt denne sesongen"
                          : " "}
                      {lopt.length > 0 && ` · ${lopt.length} ${lopt.length === 1 ? "tur" : "turer"} i sesongen`}
                    </div>
                  </div>
                </Link>
                <button
                  type="button"
                  onClick={() => rapport.mutate(r)}
                  disabled={rapport.isPending}
                  className="m-2 min-h-12 shrink-0 self-center rounded-control px-4 text-sm font-semibold text-link hover:bg-raised"
                >
                  Rapport (PDF)
                </button>
              </li>
            );
          })}
        </ul>
        {ruter.isPending && <Laster ramme={false} />}
        {ruter.isSuccess && aktive.length === 0 && <Empty>Ingen ruter ennå.</Empty>}
      </section>
    </div>
  );
}

/** Samlet lengde på veiene som er tegnet i ruten (jobb og transport), i meter. */
function lengdeVeier(r: Rute): number {
  let sum = 0;
  for (const v of r.roads) {
    const g = v.geometry as { type?: string; coordinates?: unknown };
    if (g.type === "LineString") sum += lengdeM(g.coordinates as [number, number][]);
    else if (g.type === "MultiLineString") for (const l of g.coordinates as [number, number][][]) sum += lengdeM(l);
  }
  return sum;
}
