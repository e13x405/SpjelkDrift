import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Ikon } from "../../ikoner";
import { ruterQuery, stederQuery } from "../../lib/drift";
import { Empty, ErrorText, Laster, PageHeader } from "../../ui";
import { useSnarvei } from "../../lib/snarvei";

export function Ruter() {
  const tilNy = useNavigate();
  useSnarvei("n", () => tilNy({ to: "/ruter/$id", params: { id: "ny" } }));
  const ruter = useQuery(ruterQuery);
  const steder = useQuery(stederQuery);
  const aktive = (ruter.data ?? []).filter((r) => !r.archived);

  return (
    <div className="max-w-3xl space-y-5">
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
      <ErrorText>{ruter.error?.message}</ErrorText>
      <section className="rounded-card border border-line bg-surface">
        <ul className="divide-y divide-line">
          {aktive.map((r) => {
            const navn = r.site_ids
              .map((id) => steder.data?.find((s) => s.id === id)?.name)
              .filter(Boolean)
              .slice(0, 4);
            return (
              <li key={r.id}>
                <Link to="/ruter/$id" params={{ id: r.id }} className="flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-raised">
                  <Ikon navn="rute" className="text-muted" />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">{r.name}</div>
                    <div className="truncate text-sm text-muted">
                      {r.site_ids.length} steder{navn.length > 0 && ` · ${navn.join(", ")}${r.site_ids.length > 4 ? " …" : ""}`}
                    </div>
                  </div>
                </Link>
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
