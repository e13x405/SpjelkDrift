// Fanene på et sted: Oversikt, Til sjåføren (hindre, snøplass og portkode), Utstyr (bygget med tegninger og kontroller), Aktivitet og Dokumenter.
import { Link } from "@tanstack/react-router";
import { useApper, useByggtillegg } from "../../lib/apper";

export type StedFane = "oversikt" | "sjafor" | "bygget" | "aktivitet" | "dokumenter";

export function StedFaner({ stedId, aktiv }: { stedId: string; aktiv: StedFane }) {
  // Utstyr, Aktivitet (feilmelding, brannvern, vedlikehold) og Dokumenter (FDV) hører til appen Bygg.
  const { bygg, sesong } = useApper();
  const { noen } = useByggtillegg();
  if (!bygg && !sesong) return null;
  const fane = (pa: boolean) =>
    "inline-flex min-h-12 items-center rounded-control px-3.5 text-[15px] " + (pa ? "bg-raised font-semibold" : "text-muted hover:bg-surface");
  return (
    <nav aria-label="Stedet" className="flex flex-wrap gap-1.5">
      <Link to="/steder/$id" params={{ id: stedId }} search={{ fane: "oversikt" }} className={fane(aktiv === "oversikt")}>
        Oversikt
      </Link>
      {sesong && (
        <Link to="/steder/$id" params={{ id: stedId }} search={{ fane: "sjafor" }} className={fane(aktiv === "sjafor")}>
          Til sjåføren
        </Link>
      )}
      {bygg && (
        <Link to="/steder/$id/bygget" params={{ id: stedId }} className={fane(aktiv === "bygget")}>
          Utstyr
        </Link>
      )}
      {noen && (
        <Link to="/steder/$id" params={{ id: stedId }} search={{ fane: "aktivitet" }} className={fane(aktiv === "aktivitet")}>
          Aktivitet
        </Link>
      )}
      {bygg && (
        <Link to="/steder/$id" params={{ id: stedId }} search={{ fane: "dokumenter" }} className={fane(aktiv === "dokumenter")}>
          Dokumenter
        </Link>
      )}
    </nav>
  );
}
