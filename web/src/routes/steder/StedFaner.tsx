// Fanene på et sted: Oversikt, Utstyr (bygget med tegninger og kontroller), Aktivitet og Dokumenter.
import { Link } from "@tanstack/react-router";

export type StedFane = "oversikt" | "bygget" | "aktivitet" | "dokumenter";

export function StedFaner({ stedId, aktiv }: { stedId: string; aktiv: StedFane }) {
  const fane = (pa: boolean) =>
    "inline-flex min-h-12 items-center rounded-control px-3.5 text-[15px] " + (pa ? "bg-raised font-semibold" : "text-muted hover:bg-surface");
  return (
    <nav aria-label="Stedet" className="flex flex-wrap gap-1.5">
      <Link to="/steder/$id" params={{ id: stedId }} search={{ fane: "oversikt" }} className={fane(aktiv === "oversikt")}>
        Oversikt
      </Link>
      <Link to="/steder/$id/bygget" params={{ id: stedId }} className={fane(aktiv === "bygget")}>
        Utstyr
      </Link>
      <Link to="/steder/$id" params={{ id: stedId }} search={{ fane: "aktivitet" }} className={fane(aktiv === "aktivitet")}>
        Aktivitet
      </Link>
      <Link to="/steder/$id" params={{ id: stedId }} search={{ fane: "dokumenter" }} className={fane(aktiv === "dokumenter")}>
        Dokumenter
      </Link>
    </nav>
  );
}
