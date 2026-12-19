// Kontroll: byggene med utstyr på ett sted. Status per bygg og vei inn til tegningene (Bygget). Selve kontrollen
// gjøres i appen, så den virker uten dekning i kjelleren: Nå › Kontroll av utstyret.
import { useQueries, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { byggetQuery } from "../../lib/bygget";
import { stederQuery } from "../../lib/drift";
import { Empty, ErrorText, Laster, PageHeader } from "../../ui";
import { Segmenter } from "../../Velger";
import { Kontrollrapporter } from "./Kontrollrapporter";
import { SideFilter } from "../Toppmeny";

const dato = (s: string) => new Date(s).toLocaleDateString("nb-NO", { day: "numeric", month: "short", year: "numeric" });

export function Kontroll() {
  const { vis } = useSearch({ strict: false }) as { vis?: "rapporter" };
  const navigate = useNavigate();
  const steder = useQuery(stederQuery);
  const aktive = (steder.data ?? []).filter((s) => !s.archived);
  const bygg = useQueries({ queries: aktive.map((s) => byggetQuery(s.id)) });
  const idag = new Date().toLocaleDateString("sv-SE");
  const rader = aktive.map((s, i) => ({ sted: s, bygget: bygg[i]?.data })).filter((r) => r.bygget);
  const medUtstyr = rader.filter((r) => r.bygget!.total > 0);
  const utenUtstyr = rader.filter((r) => r.bygget!.total === 0);
  const laster = steder.isPending || bygg.some((b) => b.isPending);

  return (
    <div className="space-y-5">
      <PageHeader title="Kontroll">
        <SideFilter />
      </PageHeader>
      <Segmenter
        etikett="Visning"
        valg={[
          { verdi: "bygg", navn: "Byggene" },
          { verdi: "rapporter", navn: "Rapporter" },
        ]}
        verdi={vis ?? "bygg"}
        onVelg={(v) => navigate({ to: "/kontroll", search: v === "rapporter" ? { vis: "rapporter" } : {}, replace: true })}
      />
      {vis === "rapporter" ? <Kontrollrapporter utenTittel /> : <>
      <p className="max-w-2xl text-muted">
        Byggene med utstyr, og hvor langt kontrollen er kommet. Kontrollen gjør du i appen: åpne <strong className="font-semibold text-text">Nå</strong> og trykk
        <strong className="font-semibold text-text"> Start</strong> under «Kontroll av utstyret». Her setter du opp utstyret, legger ut tegningene og leser rapportene.
      </p>
      <ErrorText>{steder.error?.message}</ErrorText>
      {laster ? (
        <Laster rader={3} />
      ) : medUtstyr.length === 0 ? (
        <Empty>Ingen bygg med utstyr ennå. Åpne et sted og skriv antall per etasje under «Bygget».</Empty>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
          {medUtstyr.map(({ sted, bygget }) => {
            const b = bygget!;
            const skal = b.units.filter((u) => !u.next_due || u.next_due <= idag).length;
            const avvik = b.units.reduce((n, u) => n + u.open_deviations, 0);
            const sist = b.units.map((u) => u.last_checked_at).filter((d): d is string => !!d).sort().at(-1);
            const tegninger = b.floors.filter((f) => f.drawing).length;
            return (
              <li key={sted.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
                <div className="min-w-0 flex-[1_1_220px]">
                  <div className="truncate font-semibold">{sted.name}</div>
                  <div className="text-sm text-muted">
                    {b.total} enheter i {b.floors.length} {b.floors.length === 1 ? "etasje" : "etasjer"} · {tegninger > 0 ? `${tegninger} med tegning` : "ingen tegninger ennå"}
                  </div>
                </div>
                <div className="flex-[1_1_200px] text-sm">
                  <div className={skal ? "font-medium" : "text-muted"}>{skal ? `${skal} skal kontrolleres nå` : "Alt er kontrollert"}</div>
                  <div className="text-muted">{sist ? `Sist ${dato(sist)}` : "Aldri kontrollert"}</div>
                </div>
                <div className={"w-28 text-sm " + (avvik ? "font-medium text-crit" : "text-muted")}>{avvik ? `${avvik} åpne avvik` : "Ingen avvik"}</div>
                <Link
                  to="/steder/$id/bygget"
                  params={{ id: sted.id }}
                  className="inline-flex min-h-12 items-center rounded-control px-3 font-semibold text-link hover:bg-raised"
                >
                  Åpne bygget
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {utenUtstyr.length > 0 && (
        <p className="text-sm text-muted">
          Uten utstyr ennå: {utenUtstyr.map((r) => r.sted.name).join(", ")}. Åpne stedet og skriv antall under «Bygget» for å komme i gang.
        </p>
      )}
      </>}
    </div>
  );
}
