// Kort om vedlikeholdsplanen for stedet, med lenke til hele planen og PDF til eier eller styret.
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Ikon } from "../../ikoner";
import { visKroner } from "../../lib/tekst";
import { lastNedPlan, tiltakQuery } from "../../lib/vedlikehold";
import { ErrorText, SecondaryButton } from "../../ui";

export function Vedlikeholdsplan({ stedId, stedNavn }: { stedId: string; stedNavn: string }) {
  const ar = new Date().getFullYear();
  const tiltak = useQuery(tiltakQuery(ar, ar + 9, stedId));
  const pdf = useMutation({ mutationFn: () => lastNedPlan(stedId, stedNavn, 10) });
  const aktive = (tiltak.data ?? []).filter((t) => t.status === "planlagt");
  const sum = aktive.reduce((s, t) => s + (t.estimated_cost_ore ?? 0), 0);
  const ma = aktive.filter((t) => t.priority === 1).length;
  return (
    <div className="space-y-2 rounded-control border border-line p-3">
      <div className="font-semibold">Vedlikeholdsplan</div>
      <p className="text-sm text-muted">
        {aktive.length
          ? `${aktive.length} planlagte tiltak de neste ti årene, til sammen ${visKroner(sum)} eks. mva.${ma ? ` ${ma} må gjøres.` : ""}`
          : "Ingen planlagte tiltak ennå."}
      </p>
      <ErrorText>{tiltak.error?.message ?? pdf.error?.message}</ErrorText>
      <div className="flex flex-wrap gap-2">
        <Link to="/vedlikehold" search={{ sted: stedId }} className="inline-flex min-h-12 items-center gap-2 rounded-control px-3 font-semibold text-link hover:bg-raised">
          <Ikon navn="verktoy" />
          Åpne planen
        </Link>
        {aktive.length > 0 && (
          <SecondaryButton disabled={pdf.isPending} onClick={() => pdf.mutate()}>
            <Ikon navn="dokument" />
            {pdf.isPending ? "Lager …" : "PDF"}
          </SecondaryButton>
        )}
      </div>
    </div>
  );
}
