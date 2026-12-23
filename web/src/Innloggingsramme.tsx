// Felles ramme for sidene før man er inne: innlogging, invitasjon og nytt passord. Skjemaet står på samme sted på alle.
import type { ReactNode } from "react";
import { SkjaerScene, SkjaerVei } from "./Skjaer";

export function Innloggingsramme({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-col lg:flex-row">
      <SkjaerScene className="h-28 shrink-0 sm:h-36 lg:hidden" />
      <main className="flex flex-1 flex-col px-6 py-8 sm:py-10 lg:px-12">
        <div className="mx-auto w-full max-w-sm">
          <img src="/ordmerke-lys.svg" alt="SpjelkDrift" className="h-9 dark:hidden" />
          <img src="/ordmerke-mork.svg" alt="SpjelkDrift" className="hidden h-9 dark:block" />
        </div>
        <div className="mx-auto w-full max-w-sm pt-8 lg:my-auto lg:py-10">{children}</div>
      </main>
      <SkjaerVei className="sticky top-0 hidden h-screen w-1/2 shrink-0 lg:block xl:w-[56%]" />
    </div>
  );
}
