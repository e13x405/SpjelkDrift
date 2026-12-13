// «Kom i gang» for en ny bedrift: de første stegene, krysset av etter hvert som de er gjort. Kan skjules.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Ikon } from "../../ikoner";
import { profilQuery } from "../../lib/avtaler";
import { invitasjonerQuery, medlemmerQuery } from "../../lib/brukere";
import { kunderQuery, stederQuery } from "../../lib/drift";
import { sjekklisterQuery } from "../../lib/kjerne";
import { Progress, TextButton } from "../../ui";

interface Steg {
  navn: string;
  hjelp: string;
  til: string;
  params?: Record<string, string>;
  ferdig: boolean;
}

export function KomIGang({ orgId, moduler }: { orgId: string; moduler: string[] }) {
  const nokkel = `sd.komigang.skjult.${orgId}`;
  const [skjult, setSkjult] = useState(() => localStorage.getItem(nokkel) === "1");
  const profil = useQuery(profilQuery);
  const steder = useQuery(stederQuery);
  const kunder = useQuery({ ...kunderQuery, enabled: moduler.includes("sesongdrift") });
  const medlemmer = useQuery(medlemmerQuery);
  const invitasjoner = useQuery(invitasjonerQuery);
  const sjekklister = useQuery(sjekklisterQuery);
  if (skjult || !profil.data || !steder.data || !medlemmer.data || !sjekklister.data) return null;

  const steg: Steg[] = [
    { navn: "Fyll inn bedriften og last opp logo", hjelp: "Vises på avtaler, rapporter og kundesiden.", til: "/innstillinger/bedrift", ferdig: !!profil.data.has_logo && !!profil.data.org_number },
    { navn: "Legg inn det første stedet", hjelp: "Vei, parkering eller bygg, tegnet på kartet.", til: "/steder/$id", params: { id: "ny" }, ferdig: steder.data.length > 0 },
    ...(moduler.includes("sesongdrift")
      ? [{ navn: "Legg inn en kunde med prisavtale", hjelp: "Grunnlaget for fakturaen.", til: "/kunder/$id", params: { id: "ny" }, ferdig: (kunder.data?.length ?? 0) > 0 }]
      : []),
    ...(moduler.includes("brannvern") || moduler.includes("vedlikehold")
      ? [{ navn: "Ta i bruk en ferdig sjekkliste", hjelp: "Brannslukkere, nødlys og andre kontroller.", til: "/sjekklister", ferdig: sjekklister.data.length > 0 }]
      : []),
    { navn: "Inviter de ansatte", hjelp: "De får en lenke og lager passord selv.", til: "/innstillinger/brukere", ferdig: medlemmer.data.length > 1 || (invitasjoner.data?.length ?? 0) > 0 },
  ];
  const gjort = steg.filter((s) => s.ferdig).length;
  if (gjort === steg.length) return null;

  const skjul = () => {
    localStorage.setItem(nokkel, "1");
    setSkjult(true);
  };

  return (
    <section className="rounded-card border border-line bg-surface p-4">
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <h2 className="font-bold">Kom i gang</h2>
        <Progress verdi={gjort / steg.length} />
        <span className="text-sm text-muted">
          {gjort} av {steg.length}
        </span>
        <TextButton className="ml-auto" onClick={skjul}>
          Skjul
        </TextButton>
      </div>
      <ol className="grid gap-1 sm:grid-cols-2">
        {steg.map((s) => (
          <li key={s.navn}>
            <Link to={s.til} params={s.params as never} className="flex min-h-12 items-start gap-3 rounded-control px-2 py-2 hover:bg-raised">
              <span className={"mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border " + (s.ferdig ? "border-ok bg-ok-bg text-ok" : "border-line text-muted")}>
                {s.ferdig ? <Ikon navn="lagre" className="size-4" /> : null}
              </span>
              <span>
                <span className={"block font-semibold " + (s.ferdig ? "text-muted line-through" : "")}>{s.navn}</span>
                {!s.ferdig && <span className="block text-sm text-muted">{s.hjelp}</span>}
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
