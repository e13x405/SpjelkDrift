// Maler: ferdige oppsett som brukes om igjen. Sjekklister følger oppgaver og kontroller, avtalevilkår kopieres inn i avtaler.
import { useQuery } from "@tanstack/react-query";
import { sjekklisterQuery } from "../lib/kjerne";
import { malerQuery } from "../lib/avtaler";
import { orgQuery } from "../lib/queries";
import { appRoute } from "../router";
import { PageHeader } from "../ui";
import { Deler, useDel, type Del } from "./Deler";
import { Sjekklister } from "./kjerne/Sjekklister";
import { Vilkarsmaler } from "./Vilkarsmaler";

export function Maler() {
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const sesongdrift = org.data?.modules.some((m) => m.module === "sesongdrift" && m.enabled);
  const sjekklister = useQuery(sjekklisterQuery);
  const vilkar = useQuery({ ...malerQuery, enabled: !!sesongdrift });

  const deler: Del[] = [
    { id: "sjekklister", navn: `Sjekklister${sjekklister.data ? ` (${sjekklister.data.length})` : ""}`, hjelp: "Punkter som sjekkes ved oppgaver og kontroller" },
    ...(sesongdrift ? [{ id: "vilkar", navn: `Avtalevilkår${vilkar.data ? ` (${vilkar.data.length})` : ""}`, hjelp: "Tekst som kopieres inn i en avtale" }] : []),
  ];
  const [valgt, velg] = useDel(deler);

  return (
    <div className="space-y-6">
      <PageHeader over="Innstillinger" title="Maler" />
      <p className="max-w-2xl text-muted">Maler lager du én gang og bruker om igjen. Da slipper dere å skrive det samme hver gang, og alle gjør det likt.</p>
      <Deler deler={deler} valgt={valgt} onVelg={velg}>
        {valgt === "sjekklister" && <Sjekklister />}
        {valgt === "vilkar" && <Vilkarsmaler />}
      </Deler>
    </div>
  );
}
