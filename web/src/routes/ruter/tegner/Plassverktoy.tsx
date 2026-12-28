// Verktøylinja mens en plass tegnes eller rettes: tre måter å tegne på, og om streken tar med eller tar bort.
import type { ReactNode } from "react";
import { PrimaryButton, TextButton } from "../../../ui";
import type { Maling } from "./Penn";

/** Penselens radius i meter. */
export const bredder = [
  { r: 1.5, navn: "Smal" },
  { r: 3, navn: "Middels" },
  { r: 6, navn: "Bred" },
];

const ikoner = {
  ring: "M5 7l8-3 7 6-3 9-9 1-4-6z",
  punkt: "M6 6h12l-4 12-8-3z M6 4.5v3 M18 4.5v3 M14 16.5v3 M6 13.5v3",
  mal: "M4 5h13v5H4z M17 7h3v5h-9v3 M9.5 15h3v6h-3z",
  med: "M12 5v14 M5 12h14",
  bort: "M5 12h14",
};

export function Plassverktoy({
  maling,
  hjorner,
  tom,
  onVerktoy,
  onBort,
  onBredde,
  onAngreHjorne,
  onFerdigHjorner,
  onFerdig,
  children,
}: {
  maling: Maling;
  /** Antall hjørner i ringen man holder på med. */
  hjorner: number;
  /** Er det ingen plass ennå? Da er det ikke noe å ta bort. */
  tom: boolean;
  onVerktoy: (v: Maling["verktoy"]) => void;
  onBort: (b: boolean) => void;
  onBredde: (r: number) => void;
  onAngreHjorne: () => void;
  onFerdigHjorner: () => void;
  onFerdig: () => void;
  /** Angre og gjør om igjen. */
  children: ReactNode;
}) {
  const { verktoy, bort, radius } = maling;
  const mal = bort ? "det som skal bort" : "det som skal brøytes";
  const hint =
    verktoy === "ring" ? `Dra en strek rundt ${mal}`
    : verktoy === "mal" ? `Mal over ${mal}`
    : hjorner >= 3 ? "Trykk på det første punktet, eller Ferdig"
    : hjorner ? "Trykk på neste hjørne"
    : tom ? "Trykk på hjørnene rundt plassen"
    : bort ? "Trykk hjørnene rundt det som skal bort" : "Dra i et punkt for å flytte det, eller trykk nye hjørner";
  return (
    <>
      <p className="gli-opp pointer-events-auto rounded-full bg-text px-4 py-2 text-center text-sm font-medium text-bg" aria-live="polite">
        {hint}
      </p>
      {/* Over verktøylinja, så den står i ro når man bytter verktøy. */}
      {verktoy === "mal" && (
        <div className="pointer-events-auto rounded-card border border-line bg-bg p-1">
          <Gruppe navn="Bredde på penselen">
            {bredder.map((b) => (
              <Valg key={b.r} paa={radius === b.r} onClick={() => onBredde(b.r)}>{b.navn}</Valg>
            ))}
          </Gruppe>
        </div>
      )}
      {hjorner > 0 && (
        <div className="pointer-events-auto flex items-center gap-1 rounded-card border border-line bg-bg p-1.5">
          <TextButton onClick={onAngreHjorne}>Fjern siste</TextButton>
          <PrimaryButton type="button" className="w-auto!" disabled={hjorner < 3} onClick={onFerdigHjorner}>
            Ferdig med ringen
          </PrimaryButton>
        </div>
      )}
      <div role="toolbar" aria-label="Tegn plassen" className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-2 rounded-card border border-line bg-bg p-1.5">
        <Gruppe navn="Verktøy">
          {([["ring", "Tegn rundt"], ["punkt", "Punkter"], ["mal", "Mal"]] as const).map(([id, tekst]) => (
            <Valg key={id} ikon={ikoner[id]} paa={verktoy === id} onClick={() => onVerktoy(id)}>
              {tekst}
            </Valg>
          ))}
        </Gruppe>
        <Gruppe navn="Hva streken gjør">
          <Valg ikon={ikoner.med} paa={!bort} onClick={() => onBort(false)}>Ta med</Valg>
          <Valg ikon={ikoner.bort} paa={bort} fare onClick={() => onBort(true)} disabled={tom}>Ta bort</Valg>
        </Gruppe>
        <div className="flex items-center gap-1">
          {children}
          <TextButton onClick={onFerdig} disabled={hjorner > 0}>Ferdig</TextButton>
        </div>
      </div>
    </>
  );
}

const Gruppe = ({ navn, children }: { navn: string; children: ReactNode }) => (
  <div role="group" aria-label={navn} className="flex gap-1 rounded-control bg-surface p-1">
    {children}
  </div>
);

function Valg({ ikon, paa, fare, disabled, onClick, children }: { ikon?: string; paa: boolean; fare?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={paa}
      disabled={disabled}
      onClick={onClick}
      className={
        "flex h-12 items-center gap-2 rounded-control px-3 font-medium whitespace-nowrap disabled:opacity-30 " +
        (!paa ? "text-text hover:bg-raised" : fare ? "bg-crit-bg font-semibold text-crit" : "bg-action font-semibold text-on-action")
      }
    >
      {ikon && (
        <svg viewBox="0 0 24 24" aria-hidden className="size-5 fill-none stroke-current" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <path d={ikon} />
        </svg>
      )}
      {children}
    </button>
  );
}
