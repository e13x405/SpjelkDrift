// Brøyteskjæret fra logoen, brukt som kjennetegn. Står det rett over et hvitt felt eller med streker helt inntil,
// ser det ut som et hustak. Derfor står det løst i streken, og på skrå på innloggingen.

/** Skjæret alene. Peker opp; fargen følger teksten. */
export function Skjaer({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 36 22" fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M4 18L18 5l14 13" />
    </svg>
  );
}

/** Strek over siden med skjæret løst midt i. */
export function SkjaerStrek() {
  return (
    <div aria-hidden="true" className="flex items-center gap-3 text-action">
      <span className="h-1 flex-1 bg-action" />
      <Skjaer className="w-10" />
      <span className="h-1 flex-1 bg-action" />
    </div>
  );
}

/** Skjæret som rydder en stripe gjennom snøen, øverst på innloggingen. */
export function SkjaerScene({ className = "" }: { className?: string }) {
  return (
    <div aria-hidden="true" className={"flex justify-center overflow-hidden bg-accent-bg " + className}>
      <svg viewBox="0 0 390 250" className="h-full shrink-0 overflow-visible">
        <g transform="translate(268 66) rotate(52) scale(.72)" strokeLinecap="round" strokeLinejoin="round">
          <path d="M-88 78L0 0L88 78V1200H-88Z" className="fill-bg" />
          <path d="M-88 78L0 0L88 78" fill="none" strokeWidth="35" className="stroke-action" />
        </g>
      </svg>
    </div>
  );
}
