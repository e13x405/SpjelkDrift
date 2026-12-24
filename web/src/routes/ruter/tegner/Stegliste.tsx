// Ruta som liste. Dra for å bytte plass. Trykk på en rad for å se den i kartet og endre den.
import { Fragment, useEffect, useRef } from "react";
import { Link } from "@tanstack/react-router";
import { Ikon } from "../../../ikoner";
import { useDraOmsortering } from "../../../lib/dra";
import { arealM2, visAreal, visMeter } from "../../../lib/geo";
import { flyttElement } from "../../../lib/rekkefolge";
import type { Stedkart } from "../../../lib/rute";
import { stedTypeNavn, visMinutter } from "../../../lib/tekst";
import { TextButton } from "../../../ui";
import { Velger, type Valg } from "../../../Velger";
import { erOmradeGeo, sammen, veiMeter, type Steg } from "./plan";

const veiNavn = { jobb: "Vei", transport: "Kjøring", omrade: "Område" };

export function Stegliste({
  steg,
  stedkart,
  nummer,
  kunder,
  valgt,
  etter,
  onVelg,
  onEndre,
  onRekkefolge,
  onTaUt,
  onEtter,
}: {
  steg: Steg[];
  stedkart: Stedkart;
  nummer: ReadonlyMap<string, number>;
  kunder: Valg[];
  valgt: string | null;
  etter: string | null;
  onVelg: (s: Steg) => void;
  onEndre: (s: Steg, samle?: string) => void;
  onRekkefolge: (s: Steg[]) => void;
  onTaUt: (key: string) => void;
  onEtter: (key: string | null) => void;
}) {
  const flytt = (fra: number, til: number) => onRekkefolge(flyttElement(steg, fra, til));
  const dra = useDraOmsortering(flytt);
  // Raden som åpnes, skal synes hele, også når den ble valgt i kartet.
  const liste = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (valgt) liste.current?.querySelector("[aria-expanded=true]")?.closest("li")?.scrollIntoView({ block: "nearest" });
  }, [valgt]);
  // Nye steg havner nederst, så lista følger med.
  const antall = useRef(steg.length);
  useEffect(() => {
    if (steg.length > antall.current && !etter) liste.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
    antall.current = steg.length;
  }, [steg.length, etter]);
  if (steg.length === 0) return <p className="px-1 py-6 text-center text-muted">Ruta er tom. Trykk på det første stedet i kartet.</p>;
  return (
    <ol ref={liste} aria-label="Ruta i rekkefølge" className="space-y-0.5">
      {steg.map((s, i) => {
        const sted = s.type === "sted" ? stedkart.get(s.key) : undefined;
        const navn = sted?.name ?? (s.type !== "sted" ? s.navn : "");
        const tid = sted?.plan_minutes ?? sted?.typical_minutes;
        const om =
          s.type === "vei"
            ? [navn && veiNavn[s.slag], s.slag !== "omrade" && visMeter(Math.round(veiMeter(s.geometry))), s.geometry.type === "MultiLineString" && `${s.geometry.coordinates.length} veier`]
            : s.type === "nytt"
              ? [stedTypeNavn(s.slag), s.geometry.type === "Polygon" && visAreal(arealM2(s.geometry.coordinates[0].slice(0, -1))), "nytt"]
              : [sted && stedTypeNavn(sted.kind), tid && visMinutter(tid)];
        const apen = valgt === s.key;
        const tittel = navn || (s.type === "vei" ? veiNavn[s.slag] : "");
        return (
          <Fragment key={s.key}>
            <li
              {...dra.rad(i)}
              className={"rounded-control " + (apen ? "bg-surface" : dra.over === i && dra.fra !== null && dra.fra !== i ? "bg-raised" : "") + (dra.fra === i ? " opacity-40" : "")}
            >
              <div className="group flex items-center">
                <button type="button" aria-expanded={apen} onClick={() => onVelg(s)} className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-control py-1.5 pl-2 text-left hover:bg-surface">
                  {s.type === "vei" ? (
                    <span aria-hidden className="grid size-7 shrink-0 place-items-center">
                      <span className={"w-5 " + (s.slag === "transport" ? "border-t-2 border-dashed border-muted" : "h-1.5 rounded-full bg-ok")} />
                    </span>
                  ) : (
                    <span className="tall grid size-7 shrink-0 place-items-center rounded-full bg-action text-sm font-semibold text-on-action">{nummer.get(s.key)}</span>
                  )}
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{tittel}</span>
                    <span className="tall block truncate text-xs text-muted">{om.filter(Boolean).join(" · ")}</span>
                  </span>
                </button>
                <span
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
                </span>
              </div>
              {apen && (
                <div className="space-y-2 px-2 pb-2">
                  {s.type !== "sted" && (
                    <input
                      aria-label="Navn"
                      value={s.navn}
                      placeholder={s.type === "vei" ? "Navn, f.eks. Furuveien" : "Navn"}
                      onChange={(e) => onEndre({ ...s, navn: e.target.value }, `navn${s.key}`)}
                      className="h-12 w-full rounded-control border border-line bg-bg px-4 outline-none focus:border-text"
                    />
                  )}
                  {s.type === "nytt" && (
                    <Velger etikett="Kunde" skjulEtikett plassholder="Kunde" valg={kunder} verdi={s.kunde} onVelg={(kunde) => onEndre({ ...s, kunde })} tomValg="Ingen kunde" />
                  )}
                  {s.type === "vei" && s.deler.length > 0 && <p className="px-2 text-sm text-muted">Dra i punktene i kartet for å legge veien om.</p>}
                  <div className="flex flex-wrap">
                    {s.type === "vei" && s.slag !== "omrade" && (
                      <TextButton onClick={() => onEndre({ ...s, slag: s.slag === "jobb" ? "transport" : "jobb" })}>{s.slag === "jobb" ? "Bare kjøring" : "Skal brøytes"}</TextButton>
                    )}
                    {s.type === "vei" && s.deler.length > 0 && (
                      <TextButton
                        onClick={() => {
                          const deler = s.deler.map((d) => d.slice().reverse()).reverse();
                          onEndre({ ...s, anker: s.anker.slice().reverse(), deler, geometry: { type: "LineString", coordinates: sammen(deler) } });
                        }}
                      >
                        Snu retningen
                      </TextButton>
                    )}
                    {sted && (
                      <Link to="/steder/$id" params={{ id: sted.id }} className="inline-flex min-h-12 items-center rounded-control px-3 font-medium text-link hover:bg-raised">
                        {erOmradeGeo((sted.geometry ?? { type: "Point" }) as never) ? "Endre form og kunde" : "Åpne stedet"}
                      </Link>
                    )}
                    {i < steg.length - 1 && <TextButton onClick={() => onEtter(s.key)}>Legg til etter denne</TextButton>}
                    <span className="contents pointer-fine:hidden">
                      <TextButton onClick={() => flytt(i, i - 1)} disabled={i === 0}>Flytt opp</TextButton>
                      <TextButton onClick={() => flytt(i, i + 1)} disabled={i === steg.length - 1}>Flytt ned</TextButton>
                    </span>
                    <button type="button" onClick={() => onTaUt(s.key)} className="inline-flex min-h-12 items-center rounded-control px-3 font-medium text-crit hover:bg-crit-bg">
                      Ta ut
                    </button>
                  </div>
                </div>
              )}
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
