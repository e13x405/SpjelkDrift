// Kort om bygget på stedssiden: hvor mye utstyr som er registrert, med lenke til «Bygget».
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Ikon } from "../../ikoner";
import { byggetQuery } from "../../lib/bygget";

export function ByggetPanel({ stedId }: { stedId: string }) {
  const bygget = useQuery(byggetQuery(stedId));
  const b = bygget.data;
  return (
    <div className="space-y-2 rounded-control border border-line p-3">
      <div className="font-semibold">Bygget</div>
      <p className="text-sm text-muted">
        {!b
          ? " "
          : b.total
            ? `${b.total} enheter i ${b.floors.length} ${b.floors.length === 1 ? "etasje" : "etasjer"}. Kontrollene følger av typen.`
            : "Skriv hvor mange slanger, dører, nødlys og slukkere hver etasje har, så følger kontrollene av seg selv."}
      </p>
      <Link
        to="/steder/$id/bygget"
        params={{ id: stedId }}
        className="inline-flex min-h-12 items-center gap-2 rounded-control px-3 font-semibold text-link hover:bg-raised"
      >
        <Ikon navn="bygg" />
        {b?.total ? "Åpne bygget" : "Registrer utstyret"}
      </Link>
    </div>
  );
}
