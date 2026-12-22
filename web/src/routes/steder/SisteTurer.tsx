// Siste turer innom stedet, med lenke til turloggen. Svarer på «når ble det brøytet her sist?».
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { turloggQuery } from "../../lib/drift";
import { klokke } from "../../lib/tekst";

const iso = (d: Date) => d.toLocaleDateString("sv-SE");
const sesongStart = () => {
  const d = new Date();
  return `${d.getMonth() >= 9 ? d.getFullYear() : d.getFullYear() - 1}-10-01`;
};
const dag = (t: string) => new Date(t).toLocaleDateString("nb-NO", { weekday: "short", day: "numeric", month: "short" });

export function SisteTurer({ stedId }: { stedId: string }) {
  const turer = useQuery(turloggQuery(sesongStart(), iso(new Date()), { sted: stedId }));
  const liste = turer.data ?? [];
  return (
    <div className="space-y-2 rounded-control border border-line p-3">
      <div className="flex items-baseline justify-between gap-3">
        <div className="font-semibold">Siste turer</div>
        {liste.length > 0 && <span className="tall text-sm text-muted">{liste.length} denne sesongen</span>}
      </div>
      {turer.isSuccess && liste.length === 0 && <p className="text-sm text-muted">Ingen turer innom stedet denne sesongen.</p>}
      {liste.length > 0 && (
        <ul className="space-y-1 text-sm">
          {liste.slice(0, 3).map((t) => (
            <li key={t.id}>
              <Link
                to="/turlogg"
                search={{ id: t.id, sted: stedId }}
                className="flex min-h-12 items-center justify-between gap-3 rounded-control px-2 hover:bg-raised"
              >
                <span className="truncate">
                  <span className="font-semibold">{dag(t.started_at)}</span> · {t.user_name}
                </span>
                <span className="tall shrink-0 text-muted">{klokke(t.started_at)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {liste.length > 3 && (
        <Link to="/turlogg" search={{ sted: stedId }} className="inline-flex min-h-12 items-center text-sm font-semibold text-link hover:underline">
          Se alle i turloggen
        </Link>
      )}
    </div>
  );
}
