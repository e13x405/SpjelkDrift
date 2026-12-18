// Fanene på et sted: Oversikt, Bygget (utstyr, tegninger, kontroller) og Dokumenter.
import { Link } from "@tanstack/react-router";

export function StedFaner({ stedId, aktiv }: { stedId: string; aktiv: "oversikt" | "bygget" }) {
  const fane = (pa: boolean) =>
    "inline-flex min-h-12 items-center rounded-control px-3.5 text-[15px] " + (pa ? "bg-raised font-semibold" : "text-muted hover:bg-surface");
  return (
    <nav aria-label="Stedet" className="flex flex-wrap gap-1.5">
      <Link to="/steder/$id" params={{ id: stedId }} className={fane(aktiv === "oversikt")}>
        Oversikt
      </Link>
      <Link to="/steder/$id/bygget" params={{ id: stedId }} className={fane(aktiv === "bygget")}>
        Bygget
      </Link>
      <Link to="/steder/$id" params={{ id: stedId }} hash="dokumenter" className={fane(false)}>
        Dokumenter
      </Link>
    </nav>
  );
}
