// Siste turer innom stedet, med lenke til turloggen. Svarer på «når ble det brøytet her sist?».
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useRolle } from "../../lib/apper";
import { turloggQuery } from "../../lib/drift";
import { klokke } from "../../lib/tekst";
import { sesongStart } from "../../lib/timer";

const iso = (d: Date) => d.toLocaleDateString("sv-SE");
const dag = (t: string) => new Date(t).toLocaleDateString("nb-NO", { weekday: "short", day: "numeric", month: "short" });

export function SisteTurer({ stedId }: { stedId: string }) {
  // Andre enn ledere får bare sine egne turer.
  const { leder } = useRolle();
  const turer = useQuery(turloggQuery(sesongStart(), iso(new Date()), { sted: stedId }));
  const liste = turer.data ?? [];
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <div className="font-semibold">{leder ? "Siste turer" : "Turene dine hit"}</div>
        {liste.length > 0 && <span className="tall text-sm text-muted">{liste.length} denne sesongen</span>}
      </div>
      {turer.isSuccess && liste.length === 0 && <p className="text-sm text-muted">{leder ? "Ingen turer innom stedet denne sesongen." : "Du har ikke vært her denne sesongen."}</p>}
      {liste.length > 0 && (
        <ul className="-mx-2 space-y-1 text-sm">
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
