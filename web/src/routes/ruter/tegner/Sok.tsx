// Ett søk for alt: stedene og kundene man har, og adresser og stedsnavn fra Kartverket.
import { useEffect, useRef, useState } from "react";
import { Ikon } from "../../../ikoner";
import { sokAdresser, sokStedsnavn, type Treff } from "../../../kart/Kartsok";

export interface Kandidat {
  id: string;
  navn: string;
  detalj?: string;
}
type Rad = { slag: "sted"; navn: string; detalj?: string; id: string } | { slag: "adresse" | "stedsnavn"; navn: string; detalj?: string; treff: Treff };

export function Sok({ steder, onSted, onAdresse, onStedsnavn, onFokus }: {
  steder: Kandidat[];
  onSted: (id: string) => void;
  /** En adresse blir et nytt sted på ruta. */
  onAdresse: (t: Treff) => void;
  /** Et stedsnavn flytter bare kartet. */
  onStedsnavn: (t: Treff) => void;
  onFokus: () => void;
}) {
  const [tekst, setTekst] = useState("");
  const [apen, setApen] = useState(false);
  const [aktiv, setAktiv] = useState(0);
  const [fraKart, setFraKart] = useState<Rad[]>([]);
  const felt = useRef<HTMLInputElement>(null);
  const s = tekst.trim();

  useEffect(() => {
    setAktiv(0);
    setFraKart([]);
    if (s.length < 3) return;
    const avbryt = new AbortController();
    const t = setTimeout(async () => {
      const [adresser, navn] = await Promise.all([sokAdresser(s, avbryt.signal).catch(() => []), sokStedsnavn(s, avbryt.signal).catch(() => [])]);
      if (avbryt.signal.aborted) return;
      setFraKart([
        ...adresser.map((x): Rad => ({ slag: "adresse", navn: x.tekst, detalj: x.detalj, treff: x })),
        ...navn.slice(0, 3).map((x): Rad => ({ slag: "stedsnavn", navn: x.tekst, detalj: x.detalj, treff: x })),
      ]);
    }, 200);
    return () => {
      clearTimeout(t);
      avbryt.abort();
    };
  }, [s]);

  const ord = s.toLocaleLowerCase("nb").split(/\s+/);
  const egne = steder.filter((k) => ord.every((o) => `${k.navn} ${k.detalj ?? ""}`.toLocaleLowerCase("nb").includes(o))).slice(0, s ? 6 : 5);
  const rader: Rad[] = [...egne.map((k): Rad => ({ slag: "sted", ...k })), ...fraKart];

  function velg(r: Rad) {
    setTekst("");
    if (r.slag === "sted") return onSted(r.id);
    felt.current?.blur();
    setApen(false);
    if (r.slag === "adresse") onAdresse(r.treff);
    else onStedsnavn(r.treff);
  }

  return (
    <div className="relative">
      <Ikon navn="sok" className="pointer-events-none absolute top-3.5 left-3 text-muted" />
      <input
        ref={felt}
        role="combobox"
        aria-expanded={apen && rader.length > 0}
        aria-label="Søk etter sted, kunde eller adresse"
        value={tekst}
        onChange={(e) => (setTekst(e.target.value), setApen(true))}
        onFocus={() => (setApen(true), onFokus())}
        onClick={() => setApen(true)}
        onBlur={() => setTimeout(() => setApen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") setAktiv((a) => Math.min(a + 1, rader.length - 1));
          else if (e.key === "ArrowUp") setAktiv((a) => Math.max(a - 1, 0));
          else if (e.key === "Enter") {
            if (apen && rader[aktiv]) velg(rader[aktiv]);
          } else if (e.key === "Escape") {
            setApen(false);
            felt.current?.blur();
          } else return;
          e.preventDefault();
        }}
        placeholder="Sted, kunde eller adresse"
        autoComplete="off"
        className="h-12 w-full rounded-control bg-raised pr-3 pl-11 outline-none placeholder:text-muted"
      />
      {apen && rader.length > 0 && (
        <ul role="listbox" className="absolute inset-x-0 z-30 mt-1 max-h-96 overflow-y-auto rounded-control border border-line bg-bg p-1">
          {rader.map((r, i) => (
            <li key={r.slag === "sted" ? r.id : `${r.slag}${r.treff.lon},${r.treff.lat}`} role="option" aria-selected={i === aktiv}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setAktiv(i)}
                onClick={() => velg(r)}
                className={"flex min-h-12 w-full items-center gap-3 rounded-control px-3 py-1.5 text-left " + (i === aktiv ? "bg-raised" : "")}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{r.navn}</span>
                  <span className="tall block truncate text-xs text-muted">{r.detalj}</span>
                </span>
                {r.slag !== "stedsnavn" && <Ikon navn="pluss" className="shrink-0 text-muted" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
