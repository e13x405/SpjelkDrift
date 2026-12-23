// Søkbart valgfelt for alt man velger fra en liste: kunder, steder, ruter, avtaler.
// Skriv deler av ord i hvilken som helst rekkefølge («hag bak» finner «Bakken, Hagen borettslag»).
// De man brukte sist står øverst, og Enter velger det øverste treffet.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

export interface Valg {
  id: string;
  navn: string;
  /** Linje nr. to, f.eks. kunde og adresse. Søkes også i. */
  detalj?: string;
}

const normaliser = (s: string) =>
  s
    .toLocaleLowerCase("nb")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

/** Hvert ord i søket må finnes et sted i navn eller detalj. */
export function passer(valg: Valg, sok: string): boolean {
  const ord = normaliser(sok).split(/\s+/).filter(Boolean);
  if (ord.length === 0) return true;
  const hoy = normaliser(`${valg.navn} ${valg.detalj ?? ""}`);
  return ord.every((o) => hoy.includes(o));
}

// Sist brukte valg per felt, lagret i nettleseren.
const SIST_MAKS = 5;
const sistNokkel = (husk: string) => `sd.sist.${husk}`;

export function sistBrukte(husk: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(sistNokkel(husk)) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function huskValg(husk: string, id: string) {
  if (!id) return;
  const liste = [id, ...sistBrukte(husk).filter((x) => x !== id)].slice(0, SIST_MAKS);
  try {
    localStorage.setItem(sistNokkel(husk), JSON.stringify(liste));
  } catch {
    // Full eller sperret lagring: da huskes det bare ikke.
  }
}

/** Det man brukte sist av det som fortsatt finnes, til forhåndsutfylling. */
export function sistBrukt(husk: string, valg: Valg[]): string {
  return sistBrukte(husk).find((id) => valg.some((v) => v.id === id)) ?? "";
}

type Rad = { type: "valg"; valg: Valg; sist: boolean } | { type: "tom" } | { type: "ny"; tekst: string };

export function Velger({
  etikett,
  valg,
  verdi,
  onVelg,
  husk,
  tomValg,
  onNy,
  nyTekst = "Ny",
  plassholder = "Søk …",
  tomEtterValg = false,
  autoFocus,
  skjulEtikett = false,
}: {
  etikett: string;
  valg: Valg[];
  /** Valgt id, eller "" for ingenting. */
  verdi: string;
  onVelg: (id: string) => void;
  /** Navn på feltet for «sist brukt». Utelatt: ingen husking. */
  husk?: string;
  /** Tekst for å velge ingenting, f.eks. «Ingen kunde». Utelatt: feltet kan ikke tømmes. */
  tomValg?: string;
  /** Gir raden «Ny … «tekst»» nederst. */
  onNy?: (tekst: string) => void;
  nyTekst?: string;
  plassholder?: string;
  /** For «legg til»-felt: tøm og bli stående etter valg, så neste kan velges med en gang. */
  tomEtterValg?: boolean;
  autoFocus?: boolean;
  /** Når raden rundt alt sier hva feltet er. Skjermlesere får etiketten uansett. */
  skjulEtikett?: boolean;
}) {
  const id = useId();
  const listeId = `${id}-liste`;
  const valgt = valg.find((v) => v.id === verdi) ?? null;
  const visning = valgt ? valgt.navn : "";
  const [sok, setSok] = useState(visning);
  const [apen, setApen] = useState(false);
  const [aktiv, setAktiv] = useState(0);
  const [skrevet, setSkrevet] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listeRef = useRef<HTMLUListElement>(null);

  // Ny verdi utenfra (eller nytt navn) vises når feltet ikke er i bruk.
  useEffect(() => {
    if (!apen) setSok(visning);
  }, [visning, apen]);

  const rader = useMemo<Rad[]>(() => {
    const q = skrevet ? sok.trim() : "";
    const sist = husk ? sistBrukte(husk) : [];
    const rang = (v: Valg) => {
      const i = sist.indexOf(v.id);
      return i === -1 ? SIST_MAKS : i;
    };
    const treff = valg
      .filter((v) => passer(v, q))
      .map((v, i) => ({ v, i, r: rang(v) }))
      .sort((a, b) => a.r - b.r || a.i - b.i)
      .map(({ v, r }): Rad => ({ type: "valg", valg: v, sist: r < SIST_MAKS }));
    const ut: Rad[] = [];
    if (tomValg && !q) ut.push({ type: "tom" });
    ut.push(...treff);
    if (onNy) ut.push({ type: "ny", tekst: q });
    return ut;
  }, [valg, sok, skrevet, husk, tomValg, onNy]);

  // Det øverste ekte treffet er markert, så Enter velger det.
  useEffect(() => {
    if (!apen) return;
    const forste = rader.findIndex((r) => r.type === "valg");
    const valgtIndeks = !skrevet ? rader.findIndex((r) => r.type === "valg" && r.valg.id === verdi) : -1;
    // Uten treff er ingenting markert, så Enter ikke lager en ny kunde ved et uhell.
    setAktiv(valgtIndeks >= 0 ? valgtIndeks : forste >= 0 ? forste : rader[0]?.type === "tom" ? 0 : -1);
  }, [rader, apen, skrevet, verdi]);

  useEffect(() => {
    listeRef.current?.querySelector<HTMLElement>(`[data-indeks="${aktiv}"]`)?.scrollIntoView({ block: "nearest" });
  }, [aktiv]);

  function apne() {
    setSkrevet(false);
    setApen(true);
  }

  function lukk() {
    setApen(false);
    setSkrevet(false);
    setSok(tomEtterValg ? "" : visning);
  }

  function velg(rad: Rad | undefined) {
    if (!rad) return;
    if (rad.type === "ny") {
      onNy?.(rad.tekst);
      setApen(false);
      setSkrevet(false);
      return;
    }
    const nyId = rad.type === "valg" ? rad.valg.id : "";
    if (husk) huskValg(husk, nyId);
    onVelg(nyId);
    setSkrevet(false);
    if (tomEtterValg) {
      setSok("");
      inputRef.current?.focus();
    } else {
      setSok(rad.type === "valg" ? rad.valg.navn : "");
      setApen(false);
    }
  }

  function tast(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!apen) return apne();
      const steg = e.key === "ArrowDown" ? 1 : -1;
      setAktiv((a) => (rader.length ? (Math.max(a, steg === 1 ? -1 : 0) + steg + rader.length) % rader.length : -1));
    } else if (e.key === "Enter") {
      if (!apen) return;
      e.preventDefault();
      velg(rader[aktiv]);
    } else if (e.key === "Escape") {
      if (apen) {
        e.preventDefault();
        lukk();
      }
    } else if (e.key === "Tab" && apen && skrevet && sok.trim()) {
      // Tab godtar det markerte treffet og går videre, som i timeføringen i Troas.
      const rad = rader[aktiv];
      if (rad?.type === "valg") velg(rad);
    }
  }

  const visSist = !skrevet && rader.some((r) => r.type === "valg" && r.sist);
  const ingenTreff = skrevet && sok.trim() && !rader.some((r) => r.type === "valg");

  return (
    <div className="relative">
      <label className="block" htmlFor={id}>
        <span className={skjulEtikett ? "sr-only" : "mb-1.5 block text-sm text-muted"}>{etikett}</span>
      </label>
      <div className="relative">
        <input
          id={id}
          ref={inputRef}
          role="combobox"
          aria-expanded={apen}
          aria-controls={listeId}
          aria-autocomplete="list"
          aria-activedescendant={apen && aktiv >= 0 ? `${id}-${aktiv}` : undefined}
          value={sok}
          placeholder={valgt || !tomValg ? plassholder : tomValg}
          autoComplete="off"
          autoFocus={autoFocus}
          onFocus={(e) => {
            e.target.select();
            apne();
          }}
          onClick={() => !apen && apne()}
          onChange={(e) => {
            setSok(e.target.value);
            setSkrevet(true);
            setApen(true);
          }}
          onBlur={() => setTimeout(lukk, 120)}
          onKeyDown={tast}
          className="h-12 w-full rounded-control border border-line bg-bg pr-10 pl-4 text-text outline-none focus:border-text"
        />
        <span aria-hidden className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted">
          <Pil />
        </span>
      </div>
      {apen && (
        <ul
          id={listeId}
          ref={listeRef}
          role="listbox"
          aria-label={etikett}
          className="absolute z-30 mt-1 max-h-[22rem] w-full min-w-[16rem] overflow-y-auto overscroll-contain rounded-control border border-line bg-bg p-1"
        >
          {visSist && <Overskrift>Sist brukt</Overskrift>}
          {rader.map((rad, i) => {
            const forsteIkkeSist =
              visSist && rad.type === "valg" && !rad.sist && (rader[i - 1]?.type !== "valg" || (rader[i - 1] as { sist: boolean }).sist);
            return (
              <li key={rad.type === "valg" ? rad.valg.id : rad.type} role="none">
                {forsteIkkeSist && <Overskrift>Alle</Overskrift>}
                <div
                  id={`${id}-${i}`}
                  data-indeks={i}
                  role="option"
                  aria-selected={i === aktiv}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => velg(rad)}
                  onMouseMove={() => i !== aktiv && setAktiv(i)}
                  className={
                    "flex min-h-12 cursor-pointer flex-col justify-center rounded-control px-3 py-2 " +
                    (i === aktiv ? "bg-raised " : "") +
                    (rad.type === "ny" ? "mt-1 font-semibold text-link" : "")
                  }
                >
                  {rad.type === "valg" ? (
                    <>
                      <span className={"truncate " + (rad.valg.id === verdi ? "font-semibold" : "")}>{rad.valg.navn}</span>
                      {rad.valg.detalj && <span className="truncate text-sm text-muted">{rad.valg.detalj}</span>}
                    </>
                  ) : rad.type === "tom" ? (
                    <span className="text-muted">{tomValg}</span>
                  ) : (
                    <span className="truncate">{rad.tekst ? `${nyTekst} «${rad.tekst}»` : nyTekst}</span>
                  )}
                </div>
              </li>
            );
          })}
          {ingenTreff && <li className="px-3 py-3 text-sm text-muted">Ingen treff på «{sok.trim()}».</li>}
          {!skrevet && rader.length === 0 && <li className="px-3 py-3 text-sm text-muted">Ingenting å velge ennå.</li>}
        </ul>
      )}
    </div>
  );
}

function Overskrift({ children }: { children: ReactNode }) {
  return <div className="px-3 pt-2 pb-1 text-xs font-semibold tracking-wide text-muted uppercase">{children}</div>;
}

function Pil() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

/** Knapperad for få, faste valg (type, prismodell): ett trykk i stedet for en nedtrekksliste. */
export function Valgknapper<T extends string>({
  etikett,
  valg,
  verdi,
  onVelg,
}: {
  etikett: string;
  valg: { verdi: T; navn: string }[];
  verdi: T;
  onVelg: (v: T) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-1.5 block text-sm text-muted">{etikett}</legend>
      <div role="radiogroup" aria-label={etikett} className="flex flex-wrap gap-2">
        {valg.map((v) => {
          const pa = v.verdi === verdi;
          return (
            <button
              key={v.verdi}
              type="button"
              role="radio"
              aria-checked={pa}
              onClick={() => onVelg(v.verdi)}
              className={
                "min-h-12 rounded-control border px-4 text-text " +
                (pa ? "border-text bg-bg font-medium" : "border-line bg-bg hover:bg-surface")
              }
            >
              {v.navn}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Kompakt bryter for å bytte visning i lister. Får alltid plass på én linje. */
export function Segmenter<T extends string>({
  etikett,
  valg,
  verdi,
  onVelg,
  paaFlate,
}: {
  etikett: string;
  valg: { verdi: T; navn: string }[];
  verdi: T;
  onVelg: (v: T) => void;
  /** Står i et kort, som har samme farge som sporet ellers har. */
  paaFlate?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={etikett}
      className={"grid w-full auto-cols-fr grid-flow-col gap-1 rounded-control p-1 " + (paaFlate ? "bg-raised" : "bg-surface sm:w-auto")}
    >
      {valg.map((v) => {
        const pa = v.verdi === verdi;
        return (
          <button
            key={v.verdi}
            type="button"
            role="radio"
            aria-checked={pa}
            onClick={() => onVelg(v.verdi)}
            className={
              "min-h-12 truncate rounded-control border px-2 sm:px-4 " +
              (pa ? "border-line bg-bg font-medium text-text" : "border-transparent text-muted hover:text-text")
            }
          >
            {v.navn}
          </button>
        );
      })}
    </div>
  );
}
