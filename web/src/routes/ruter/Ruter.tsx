// Rutene med sjåføren sin. Navnet åpner ruta i kartet, og sjåføren byttes rett i listen.
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Ikon } from "../../ikoner";
import { ruterDatoQuery, turloggQuery } from "../../lib/drift";
import { useSnarvei } from "../../lib/snarvei";
import { sistTekst, visMinutter } from "../../lib/tekst";
import { sesongStart } from "../../lib/timer";
import type { Rute } from "../../lib/typer";
import { ErrorText, hovedKnappKlasse, Laster, PageHeader, Tom } from "../../ui";
import { ByttSjafor } from "../oversikt/RuteRad";
import { iDag } from "./RodeRapport";

export function Ruter() {
  const tilNy = useNavigate();
  useSnarvei("n", () => tilNy({ to: "/ruter/$id", params: { id: "ny" } }));
  const ruter = useQuery(ruterDatoQuery(iDag()));
  const aktive = (ruter.data ?? []).filter((r) => !r.archived);
  const turer = useQuery(turloggQuery(sesongStart(), iDag()));
  const sist = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of turer.data ?? []) if (t.route_id && t.started_at > (m.get(t.route_id) ?? "")) m.set(t.route_id, t.started_at);
    return m;
  }, [turer.data]);
  const nyRute = (
    <Link to="/ruter/$id" params={{ id: "ny" }} className={hovedKnappKlasse}>
      <Ikon navn="pluss" />
      Ny rute
    </Link>
  );

  if (ruter.isSuccess && aktive.length === 0)
    return (
      <div className="max-w-4xl space-y-5">
        <PageHeader title="Ruter" />
        <Tom ikon="rute" tittel="Lag den første ruta" handling={nyRute}>
          En rute er stedene én sjåfør tar på en tur, i rekkefølge.
        </Tom>
      </div>
    );

  return (
    <div className="max-w-4xl space-y-5">
      <PageHeader title={ruter.isSuccess ? `${aktive.length} ${aktive.length === 1 ? "rute" : "ruter"}` : "Ruter"}>{nyRute}</PageHeader>
      <ErrorText>{ruter.error?.message}</ErrorText>
      {ruter.isPending ? (
        <Laster />
      ) : (
        <ul className="divide-y divide-line rounded-card bg-surface">
          {aktive.map((r) => (
            <Rad key={r.id} rute={r} sist={sist.get(r.id)} turerKlare={turer.isSuccess} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Rad({ rute: r, sist, turerKlare }: { rute: Rute; sist?: string; turerKlare: boolean }) {
  const [bytter, setBytter] = useState(false);
  const idag = r.assignment_for_date ?? r.assignment;
  const byttet = idag.user_id !== r.assignment.user_id;
  const e = r.estimate;
  const om = [
    `${r.site_ids.length} ${r.site_ids.length === 1 ? "sted" : "steder"}`,
    e.sites_with_time > 0 && e.sites_with_time === e.sites_total && `ca. ${visMinutter(e.minutes)}`,
    turerKlare && (sist ? `sist kjørt ${sistTekst(sist)}` : "ikke kjørt i vinter"),
  ].filter(Boolean);
  return (
    <li>
      <div className="flex items-stretch">
        <Link to="/ruter/$id" params={{ id: r.id }} className="flex min-h-18 min-w-0 flex-1 flex-col justify-center px-4 py-3 hover:bg-raised">
          <span className="block truncate font-semibold">{r.name}</span>
          <span className="tall block truncate text-sm text-muted">{om.join(" · ")}</span>
        </Link>
        <button
          type="button"
          aria-expanded={bytter}
          aria-label={`Sjåfør på ${r.name}: ${idag.user_name ?? "ingen"}`}
          onClick={() => setBytter((v) => !v)}
          className="flex w-36 shrink-0 items-center gap-2 px-4 text-left hover:bg-raised sm:w-56"
        >
          <span className="min-w-0 flex-1">
            <span className={"block truncate " + (idag.user_name ? "" : "text-crit")}>{idag.user_name ?? "Ingen sjåfør"}</span>
            {(byttet || idag.equipment_name) && (
              <span className="block truncate text-sm text-muted">{[byttet && "bare i dag", idag.equipment_name].filter(Boolean).join(" · ")}</span>
            )}
          </span>
          <Ikon navn={bytter ? "opp" : "ned"} className="shrink-0 text-muted" />
        </button>
      </div>
      {bytter && <ByttSjafor rute={r} naar={byttet ? "idag" : "fast"} lukk={() => setBytter(false)} />}
    </li>
  );
}
