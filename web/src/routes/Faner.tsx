// Sidene i området som en rad man kan sveipe i. Vises bare på telefon: på større skjermer ligger de i menyen
// til venstre (se AppShell). Står man på en «Mer»-side, kommer den med i raden.
import { Link } from "@tanstack/react-router";
import type { Fane, Omrade } from "../navigasjon";

export function Faner({ omrade, aktiv }: { omrade: Omrade; aktiv: Fane; }) {
  if (omrade.faner.length < 2) return null;
  return (
    <nav aria-label={omrade.navn} className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 sm:-mx-6 sm:px-6 md:hidden">
      {omrade.faner.map((f) => (
        <Link
          key={f.til}
          to={f.til}
          className={
            "flex min-h-12 shrink-0 items-center rounded-control px-4 text-[15px] " +
            (f === aktiv ? "bg-raised font-medium text-text" : "bg-surface text-muted")
          }
        >
          {f.navn}
        </Link>
      ))}
    </nav>
  );
}
