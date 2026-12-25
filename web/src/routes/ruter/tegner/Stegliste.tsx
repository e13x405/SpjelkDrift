// Ruta som liste. Dra for å bytte plass. Trykk på en rad for å finne den i kartet og endre den der.
import { Fragment, useEffect, useRef } from "react";
import { Ikon } from "../../../ikoner";
import { useDraOmsortering } from "../../../lib/dra";
import { omradeTekst } from "../../../kart/OmradeForm";
import { visMeter } from "../../../lib/geo";
import { flyttElement } from "../../../lib/rekkefolge";
import type { Stedkart } from "../../../lib/rute";
import { stedTypeNavn, visMinutter } from "../../../lib/tekst";
import { erOmradeGeo, veiMeter, type Steg } from "./plan";

const veiNavn = { jobb: "Vei", transport: "Kjøring" };

/** Ruller bare lista. `scrollIntoView` ville også dratt opp arket på telefon. */
function visRad(rad: Element | null | undefined) {
  const boks = rad?.closest("[data-rull]");
  if (!rad || !boks) return;
  const [r, b] = [rad.getBoundingClientRect(), boks.getBoundingClientRect()];
  if (r.bottom > b.bottom) boks.scrollBy({ top: r.bottom - b.bottom });
  else if (r.top < b.top) boks.scrollBy({ top: r.top - b.top });
}

export function Stegliste({
  steg,
  stedkart,
  nummer,
  valgt,
  etter,
  merket,
  onVelg,
  onRekkefolge,
  onEtter,
}: {
  steg: Steg[];
  stedkart: Stedkart;
  nummer: ReadonlyMap<string, number>;
  valgt: string | null;
  etter: string | null;
  /** Når ruta deles: stegene som skal over i den nye. */
  merket: ReadonlySet<string> | null;
  onVelg: (s: Steg) => void;
  onRekkefolge: (s: Steg[]) => void;
  onEtter: (key: string | null) => void;
}) {
  const flytt = (fra: number, til: number) => onRekkefolge(flyttElement(steg, fra, til));
  const dra = useDraOmsortering(flytt);
  // Raden skal synes også når den ble valgt i kartet.
  const liste = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (valgt) visRad(liste.current?.querySelector("[aria-pressed=true]")?.closest("li"));
  }, [valgt]);
  // Nye steg havner nederst, så lista følger med.
  const antall = useRef(steg.length);
  useEffect(() => {
    if (steg.length > antall.current && !etter) visRad(liste.current?.lastElementChild);
    antall.current = steg.length;
  }, [steg.length, etter]);
  if (steg.length === 0) return <p className="px-1 py-6 text-center text-muted">Ruta er tom.</p>;
  return (
    <ol ref={liste} aria-label="Ruta i rekkefølge" className="space-y-0.5">
      {steg.map((s, i) => {
        const sted = s.type === "sted" ? stedkart.get(s.key) : undefined;
        const navn = sted?.name ?? (s.type !== "sted" ? s.navn : "");
        const tid = sted?.plan_minutes ?? sted?.typical_minutes;
        const om =
          s.type === "vei"
            ? [navn && veiNavn[s.slag], visMeter(Math.round(veiMeter(s.geometry))), s.geometry.type === "MultiLineString" && `${s.geometry.coordinates.length} veier`]
            : s.type === "nytt"
              ? [stedTypeNavn(s.slag), erOmradeGeo(s.geometry) && omradeTekst(s.geometry), "nytt"]
              : [sted && stedTypeNavn(sted.kind), tid && visMinutter(tid)];
        const apen = merket ? merket.has(s.key) : valgt === s.key;
        const tittel = navn || (s.type === "vei" ? veiNavn[s.slag] : "");
        return (
          <Fragment key={s.key}>
            <li
              {...dra.rad(i)}
              className={"rounded-control " + (apen ? "bg-surface" : dra.over === i && dra.fra !== null && dra.fra !== i ? "bg-raised" : "") + (dra.fra === i ? " opacity-40" : "")}
            >
              <div className="group flex items-center">
                <button type="button" aria-pressed={apen} onClick={() => onVelg(s)} className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-control py-1.5 pl-2 text-left hover:bg-surface">
                  {s.type === "vei" ? (
                    <span aria-hidden className="grid size-7 shrink-0 place-items-center">
                      <span className={"w-5 " + (s.slag === "transport" ? "border-t-2 border-dashed border-muted" : "h-1.5 rounded-full bg-ok")} />
                    </span>
                  ) : (
                    <span className={"tall grid size-7 shrink-0 place-items-center rounded-full text-sm font-semibold " + (merket?.has(s.key) ? "bg-text text-bg" : "bg-action text-on-action")}>{nummer.get(s.key)}</span>
                  )}
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{tittel}</span>
                    <span className="tall block truncate text-xs text-muted">{om.filter(Boolean).join(" · ")}</span>
                  </span>
                </button>
                {!merket && <span
                  {...dra.handtak(i)}
                  role="button"
                  tabIndex={0}
                  title="Dra for å flytte, eller bruk piltastene"
                  aria-label={`Flytt ${tittel}`}
                  onKeyDown={(e) => {
                    const d = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
                    if (!d) return;
                    e.preventDefault();
                    if (i + d >= 0 && i + d < steg.length) flytt(i, i + d);
                  }}
                  className="grid size-12 shrink-0 cursor-grab place-items-center rounded-control text-muted hover:bg-raised active:cursor-grabbing pointer-coarse:hidden"
                >
                  <Ikon navn="dra" />
                </span>}
              </div>
            </li>
            {etter === s.key && (
              <li className="flex items-center gap-2 pl-2">
                <span aria-hidden className="h-0.5 w-7 rounded-full bg-action" />
                <span className="flex-1 text-sm font-medium">Neste settes inn her</span>
                <button type="button" onClick={() => onEtter(null)} className="min-h-12 rounded-control px-3 text-sm font-medium text-link hover:bg-raised">
                  Legg bakerst i stedet
                </button>
              </li>
            )}
          </Fragment>
        );
      })}
    </ol>
  );
}
