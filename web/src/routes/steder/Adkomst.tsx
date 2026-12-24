// Hvordan sjåføren kommer inn på stedet: portkode, kort eller et nummer som åpner bommen, og hvem som har tilgang.
// Alt er skjult til man ber om det, så det ikke står på skjermen når noen ser over skulderen.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import type { Adkomst } from "@spjelkdrift/api";
import { Ikon } from "../../ikoner";
import { brukereQuery } from "../../lib/kjerne";
import { lagreAdkomst, portkoderQuery, type AdkomstInn } from "../../lib/stedsinfo";
import { ErrorText, Field, SecondaryButton, TextButton } from "../../ui";
import { Segmenter, Velger } from "../../Velger";
import { useSjaforer } from "../oversikt/RuteRad";

export function AdkomstKort({ stedId, kanEndre }: { stedId: string; kanEndre: boolean }) {
  const alle = useQuery(portkoderQuery);
  const lagret = alle.data?.find((k) => k.site_id === stedId);
  const [vis, setVis] = useState(false);
  const [endrer, setEndrer] = useState(false);
  return (
    <section className="rounded-card bg-surface p-4">
      <h2 className="font-semibold">Adkomst</h2>
      <p className="mt-1 text-sm text-muted">Portkode, kort eller nummer som åpner bommen. Vises bare for ledere og dem som kjører, aldri for kunden.</p>
      <ErrorText>{alle.error?.message}</ErrorText>
      {endrer ? (
        <Skjema stedId={stedId} lagret={lagret} lukk={() => setEndrer(false)} />
      ) : lagret ? (
        <>
          <dl className="mt-2 space-y-1">
            {(
              [
                ["Kode", lagret.code],
                ["Kort", lagret.card],
                ["Ring", lagret.phone],
              ] as const
            ).map(
              ([navn, verdi]) =>
                verdi && (
                  <div key={navn} className="flex items-baseline gap-3">
                    <dt className="w-12 shrink-0 text-sm text-muted">{navn}</dt>
                    <dd className="tall min-w-0 text-lg font-semibold break-words">{vis ? verdi : "••••"}</dd>
                  </div>
                ),
            )}
          </dl>
          {kanEndre ? <HvemHar adkomst={lagret} /> : !lagret.has_access && <p className="mt-2 text-sm text-warn">Du står ikke på listen over dem som har tilgang. Snakk med lederen.</p>}
          <div className="mt-1 -ml-3 flex flex-wrap">
            <TextButton onClick={() => setVis((v) => !v)}>{vis ? "Skjul" : "Vis"}</TextButton>
            {kanEndre && <TextButton onClick={() => setEndrer(true)}>Endre</TextButton>}
          </div>
        </>
      ) : (
        alle.isSuccess &&
        (kanEndre ? (
          <SecondaryButton className="mt-3" onClick={() => setEndrer(true)}>
            <Ikon navn="pluss" />
            Legg til adkomst
          </SecondaryButton>
        ) : (
          <p className="mt-2">Ingenting er lagt inn.</p>
        ))
      )}
    </section>
  );
}

function HvemHar({ adkomst }: { adkomst: Adkomst }) {
  const brukere = useQuery(brukereQuery);
  if (!adkomst.people || !brukere.data) return null;
  const navn = brukere.data.filter((b) => adkomst.people!.includes(b.id)).map((b) => b.name);
  return <p className={"mt-2 text-sm " + (navn.length ? "text-muted" : "text-warn")}>{navn.length ? `Tilgang: ${navn.join(", ")}` : "Ingen har tilgang ennå."}</p>;
}

function Skjema({ stedId, lagret, lukk }: { stedId: string; lagret?: Adkomst; lukk: () => void }) {
  const qc = useQueryClient();
  const sjaforer = useSjaforer();
  const brukere = useQuery(brukereQuery);
  const [kode, setKode] = useState(lagret?.code ?? "");
  const [kort, setKort] = useState(lagret?.card ?? "");
  const [nummer, setNummer] = useState(lagret?.phone ?? "");
  const [hvem, setHvem] = useState<"alle" | "noen">(lagret?.people ? "noen" : "alle");
  const [folk, setFolk] = useState<string[]>(lagret?.people ?? []);
  // En kode kan alle bruke. Kort og nummer er det noen som mangler.
  const personlig = !!(kort.trim() || nummer.trim());
  const lagre = useMutation({
    meta: { melding: "Adkomsten er lagret" },
    mutationFn: (body: AdkomstInn) => lagreAdkomst(stedId, body),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: portkoderQuery.queryKey });
      lukk();
    },
  });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    lagre.mutate({ code: kode, card: kort, phone: nummer, people: personlig && hvem === "noen" ? folk : null });
  };
  const navn = (id: string) => brukere.data?.find((b) => b.id === id)?.name ?? "";
  return (
    <form onSubmit={onSubmit} className="mt-3 space-y-3">
      <Field label="Portkode" value={kode} maxLength={100} autoComplete="off" autoFocus onChange={(e) => setKode(e.target.value)} />
      <Field label="Kort eller nøkkel" value={kort} maxLength={100} autoComplete="off" placeholder="F.eks. blått kort merket Bom 3" onChange={(e) => setKort(e.target.value)} />
      <Field label="Ring for å åpne" type="tel" value={nummer} maxLength={30} autoComplete="off" placeholder="Nummeret til bommen" onChange={(e) => setNummer(e.target.value)} />
      {personlig && (
        <div className="space-y-2">
          <p className="text-sm text-muted">{kort.trim() && nummer.trim() ? "Hvem har tilgang?" : kort.trim() ? "Hvem har kortet?" : "Hvem er registrert på nummeret?"}</p>
          <Segmenter
            etikett="Hvem har tilgang"
            valg={[
              { verdi: "alle", navn: "Alle" },
              { verdi: "noen", navn: "Bare noen" },
            ]}
            verdi={hvem}
            onVelg={setHvem}
          />
          {hvem === "noen" && (
            <>
              <Velger
                etikett="Legg til person"
                skjulEtikett
                plassholder="Legg til person"
                tomEtterValg
                valg={sjaforer.filter((s) => !folk.includes(s.id))}
                verdi=""
                onVelg={(id) => id && setFolk((f) => [...f, id])}
              />
              <ul>
                {folk.map((id) => (
                  <li key={id} className="flex items-center justify-between gap-2 pl-4">
                    <span className="truncate">{navn(id)}</span>
                    <TextButton type="button" aria-label={`Fjern ${navn(id)}`} onClick={() => setFolk((f) => f.filter((x) => x !== id))}>
                      Fjern
                    </TextButton>
                  </li>
                ))}
              </ul>
              <p className="text-sm text-muted">Du får beskjed når du setter noen andre på ruta.</p>
            </>
          )}
        </div>
      )}
      <ErrorText>{lagre.error?.message}</ErrorText>
      <div className="flex flex-wrap items-center gap-2">
        <SecondaryButton type="submit" disabled={lagre.isPending}>
          Lagre
        </SecondaryButton>
        <TextButton type="button" onClick={lukk}>
          Avbryt
        </TextButton>
      </div>
    </form>
  );
}
