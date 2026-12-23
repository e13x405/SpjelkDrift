// Brøyteskjæret fra logoen, brukt som kjennetegn. Står det rett over et hvitt felt eller med streker helt inntil,
// ser det ut som et hustak. Derfor står det løst i streken, og på skrå på innloggingen.

/** Skjæret alene. Peker opp; fargen følger teksten. */
function Skjaer({ className }: { className?: string }) {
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

/** Stor flate ved siden av innloggingen: skjæret har ryddet veien et stykke, og brøytestikkene viser resten. */
export function SkjaerVei({ className = "" }: { className?: string }) {
  const stikker = "M590 268C640 180 740 130 760 -60";
  return (
    <div aria-hidden="true" className={"overflow-hidden bg-accent-bg " + className}>
      <svg viewBox="0 0 800 900" preserveAspectRatio="xMidYMid slice" className="size-full" fill="none" strokeLinecap="round" strokeLinejoin="round">
        {/* Veien som gjenstår */}
        <g className="stroke-link" strokeWidth="9" strokeDasharray="0 62">
          <path d={stikker} transform="translate(-72 -44)" />
          <path d={stikker} transform="translate(72 44)" />
        </g>
        {/* Ryddet: innkjørsler, plass og vei */}
        <g className="stroke-bg">
          <path d="M340 640L170 520" strokeWidth="62" />
          <path d="M430 560L640 640" strokeWidth="62" />
          <path d="M80 1000C80 760 330 740 410 580C460 480 480 430 530 352" strokeWidth="132" strokeLinecap="butt" />
        </g>
        <g className="fill-bg">
          <rect x="85" y="414" width="130" height="120" rx="20" transform="rotate(35 150 474)" />
          <rect x="600" y="600" width="140" height="116" rx="20" transform="rotate(21 670 658)" />
        </g>
        <g transform="translate(530 352) rotate(32) scale(.75)">
          <path d="M-88 3V0L0 -78L88 0V3Z" className="fill-bg" />
          <path d="M-88 0L0 -78L88 0" strokeWidth="35" className="stroke-action" />
        </g>
      </svg>
    </div>
  );
}

/** Logoen nederst på sidene kunden ser. Forelderen er en kolonne som fyller skjermen, så den står helt nede. */
export function LogoBunn({ children }: { children: string }) {
  return (
    <footer className="mt-auto flex items-center justify-center gap-2.5 pt-6 text-sm text-muted">
      {children}
      <img src="/logo-lys.svg" alt="SpjelkDrift" className="h-7 dark:hidden" />
      <img src="/logo-mork.svg" alt="SpjelkDrift" className="hidden h-7 dark:block" />
    </footer>
  );
}
