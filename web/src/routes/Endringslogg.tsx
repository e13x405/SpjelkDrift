// Endringsloggen for hele bedriften: hvem gjorde hva og når. Bare ledelsen.
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { brukereQuery, brukerValg } from "../lib/kjerne";
import { orgQuery } from "../lib/queries";
import { appRoute } from "../router";
import { Card, PageHeader } from "../ui";
import { Velger } from "../Velger";
import { Linjer } from "./Historikk";

const typer = [
  { id: "task", navn: "Oppgaver" },
  { id: "deviation", navn: "Avvik" },
  { id: "site", navn: "Steder" },
  { id: "customer", navn: "Kunder" },
  { id: "route", navn: "Ruter" },
  { id: "trip", navn: "Turer" },
  { id: "time_entry", navn: "Timer" },
  { id: "agreement", navn: "Avtaler" },
  { id: "equipment", navn: "Maskiner" },
  { id: "incident", navn: "HMS-hendelser" },
  { id: "object", navn: "Objekter" },
  { id: "file", navn: "Filer og bilder" },
  { id: "user", navn: "Brukere" },
  { id: "organization", navn: "Bedriften" },
];

export function Endringslogg() {
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const brukere = useQuery({ ...brukereQuery, enabled: !!orgId });
  const [type, setType] = useState("");
  const [person, setPerson] = useState("");
  const admin = org.data?.role === "administrator";
  const filter = { ...(type ? { entity: type } : {}), ...(person ? { user_id: person } : {}) };

  return (
    <div className="max-w-3xl space-y-5">
      <PageHeader over="Innstillinger" title="Endringslogg" />
      <p className="text-muted">
        Alt som lagres, står her: hvem som gjorde det og når.{" "}
        {admin ? "Trykk «Vis endringen» for å se hva som sto der før." : "Administrator kan også se hva som sto der før."}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Velger etikett="Hva" tomValg="Alt" plassholder="Søk" valg={typer} verdi={type} onVelg={setType} />
        <Velger etikett="Person" tomValg="Alle" plassholder="Søk person" valg={brukerValg(brukere.data)} verdi={person} onVelg={setPerson} />
      </div>
      <Card>
        <Linjer filter={filter} medLenke />
      </Card>
    </div>
  );
}
