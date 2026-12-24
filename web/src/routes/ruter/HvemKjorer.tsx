// Hvem som kjører ruta: den faste, og de neste sju dagene. Trykk på en dag for å bytte bare den.
import { useState } from "react";
import { isoDato, plussDager } from "../../lib/timer";
import type { Rute } from "../../lib/typer";
import { Profilbilde } from "../../Profilbilde";
import { ErrorText, TextButton } from "../../ui";
import { Velger } from "../../Velger";
import { TilgangVarsel, useTilgang } from "./Tilgang";
import { useSettSjafor, useSjaforer } from "../oversikt/RuteRad";

const DAGER = 7;

const forDag = (r: Rute, dato: string) => r.nights.find((n) => n.date === dato)?.assignment ?? r.assignment;
const fornavn = (n: string) => n.split(" ")[0];

export function HvemKjorer({ rute, ruter, leder }: { rute: Rute; ruter: Rute[]; leder: boolean }) {
  // «fast», en dato, eller ingenting åpent.
  const [velger, setVelger] = useState<string | null>(null);
  const fast = rute.assignment;
  const dager = Array.from({ length: DAGER }, (_, i) => {
    const d = plussDager(new Date(), i);
    const dato = isoDato(d);
    const a = forDag(rute, dato);
    return { dato, d, a, byttet: a.user_id !== fast.user_id };
  });

  // Den faste og de som er satt inn denne uka, én gang hver.
  const kjorer = [...new Map([fast, ...dager.map((x) => x.a)].map((a) => [a.user_id, a])).values()];

  const veksle = (v: string) => setVelger((x) => (x === v ? null : v));

  return (
    <section aria-label="Hvem kjører" className="rounded-card bg-surface">
      <div className="flex min-h-16 items-center gap-3 py-2 pr-2 pl-4">
        {fast.user_name ? (
          <Profilbilde brukerId={fast.user_id ?? undefined} navn={fast.user_name} className="size-10 bg-line text-sm" />
        ) : (
          <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full border-2 border-dashed border-crit text-crit">
            ?
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className={"truncate font-semibold " + (fast.user_name ? "" : "text-crit")}>{fast.user_name ?? "Ingen fast sjåfør"}</div>
          {(fast.user_name || fast.equipment_name) && (
            <div className="truncate text-sm text-muted">{[fast.user_name && "Fast sjåfør", fast.equipment_name].filter(Boolean).join(" · ")}</div>
          )}
        </div>
        {leder && (
          <TextButton aria-expanded={velger === "fast"} onClick={() => veksle("fast")}>
            {fast.user_name ? "Bytt" : "Velg"}
          </TextButton>
        )}
      </div>
      <ul className="grid grid-cols-7 gap-0.5 border-t border-line p-1.5">
        {dager.map(({ dato, d, a, byttet }, i) => {
          const ukedag = i === 0 ? "I dag" : d.toLocaleDateString("nb-NO", { weekday: "short" }).replace(".", "");
          const innhold = (
            <>
              <span className="text-xs text-muted">{ukedag}</span>
              {a.user_name ? (
                <Profilbilde brukerId={a.user_id ?? undefined} navn={a.user_name} className={"size-8 text-xs " + (byttet ? "bg-text text-bg" : "bg-line")} />
              ) : (
                <span className="grid size-8 place-items-center rounded-full border-2 border-dashed border-crit text-sm font-semibold text-crit">?</span>
              )}
              <span className={"w-full truncate text-xs " + (a.user_name ? (byttet ? "font-semibold" : "text-muted") : "text-crit")}>{a.user_name ? fornavn(a.user_name) : "Ingen"}</span>
            </>
          );
          const klasse = "flex w-full min-w-0 flex-col items-center gap-1 rounded-control px-0.5 py-2 text-center ";
          return (
            <li key={dato} className="min-w-0">
              {leder ? (
                <button
                  type="button"
                  aria-expanded={velger === dato}
                  aria-label={`${d.toLocaleDateString("nb-NO", { weekday: "long", day: "numeric", month: "long" })}: ${a.user_name ?? "ingen sjåfør"}. Bytt`}
                  onClick={() => veksle(dato)}
                  className={klasse + (velger === dato ? "bg-raised" : "hover:bg-raised")}
                >
                  {innhold}
                </button>
              ) : (
                <div className={klasse}>{innhold}</div>
              )}
            </li>
          );
        })}
      </ul>
      {kjorer.map((a) => (
        <TilgangVarsel key={a.user_id ?? ""} steder={rute.site_ids} id={a.user_id} navn={a.user_name} className="px-4 pb-3" />
      ))}
      {velger && <Bytt key={velger} rute={rute} ruter={ruter} dag={dager.find((x) => x.dato === velger)} lukk={() => setVelger(null)} />}
    </section>
  );
}

interface Dag {
  dato: string;
  d: Date;
  a: Rute["assignment"];
  byttet: boolean;
}

/** Velg sjåfør for én dag, eller fast når `dag` mangler. Valget lagres med en gang. */
function Bytt({ rute, ruter, dag, lukk }: { rute: Rute; ruter: Rute[]; dag?: Dag; lukk: () => void }) {
  const sjaforer = useSjaforer();
  const tilgang = useTilgang();
  const sett = useSettSjafor();
  const fast = rute.assignment;
  // Den som alt har en rute den dagen, kan velges, men det skal synes.
  const valg = sjaforer
    .map((s) => {
      const andre = ruter.filter((r) => r.id !== rute.id && (dag ? forDag(r, dag.dato) : r.assignment).user_id === s.id).map((r) => r.name);
      return { ...s, detalj: andre.length ? `Kjører ${andre.join(" og ")}` : "Ledig", opptatt: andre.length };
    })
    .sort((a, b) => a.opptatt - b.opptatt);
  const lagre = (sjafor: string | null) => sett.mutate({ rute, sjafor, dato: dag?.dato ?? null }, { onSuccess: lukk });
  return (
    <div className="space-y-1 px-4 pt-1 pb-3">
      <Velger
        etikett={dag ? `Bare ${dag.dato === isoDato(new Date()) ? "i dag" : dag.d.toLocaleDateString("nb-NO", { weekday: "long", day: "numeric", month: "long" })}` : "Fast sjåfør"}
        plassholder="Søk person"
        tomValg="Ingen sjåfør"
        valg={tilgang.merk(valg, rute.site_ids)}
        verdi={(dag ? dag.a : fast).user_id ?? ""}
        onVelg={(id) => lagre(id || null)}
      />
      {dag?.byttet && (
        <TextButton className="-ml-3" disabled={sett.isPending} onClick={() => lagre(fast.user_id ?? null)}>
          {fast.user_name ? `Tilbake til ${fornavn(fast.user_name)}` : "Fjern byttet"}
        </TextButton>
      )}
      <ErrorText>{sett.error?.message}</ErrorText>
    </div>
  );
}
