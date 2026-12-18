// Kontrollrapportene for alle steder på ett sted: åpne som PDF eller send videre til eieren.
// Det eieren eller tilsynet spør etter, uten å måtte lete gjennom hvert bygg.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { dato } from "../../lib/kjerne";
import { iso, kontrollrapportPdf, kontrollrapporterQuery, lagre, send, sendtTekst, type Kontrollrapport } from "../../lib/verdi";
import { Badge, Empty, ErrorText, Laster, PageHeader, SecondaryButton, TextButton } from "../../ui";
import { Segmenter } from "../../Velger";

type Periode = "30" | "kvartal" | "ar";

function periode(p: Periode): [string, string] {
  const n = new Date();
  const til = iso(n);
  if (p === "30") return [iso(new Date(n.getTime() - 30 * 86_400_000)), til];
  if (p === "kvartal") return [iso(new Date(n.getFullYear(), n.getMonth() - 3, n.getDate())), til];
  return [`${n.getFullYear()}-01-01`, til];
}

export function Kontrollrapporter({ utenTittel = false }: { utenTittel?: boolean }) {
  const [valg, setValg] = useState<Periode>("kvartal");
  const [fra, til] = periode(valg);
  const rapporter = useQuery({ ...kontrollrapporterQuery(fra, til), placeholderData: (f) => f });
  const [jobber, setJobber] = useState<string | null>(null);
  const [feil, setFeil] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const liste = rapporter.data ?? [];
  const enheter = liste.reduce((s, r) => s + r.checked, 0);
  const apne = liste.reduce((s, r) => s + r.deviations, 0);

  async function gjor(r: Kontrollrapport, hva: "pdf" | "detaljert" | "send") {
    setFeil(null);
    setInfo(null);
    setJobber(r.round_id + hva);
    try {
      const fil = await kontrollrapportPdf(r.round_id, r.site_name, r.started_at, hva === "detaljert");
      if (hva !== "send") return lagre(fil);
      const d = dato(r.started_at);
      const resultat = await send(fil, {
        til: r.customer_email,
        emne: `Kontrollrapport for ${r.site_name}, ${d}`,
        tekst: `Hei,\n\nHer er kontrollrapporten for ${r.site_name} fra ${d}. ${
          r.deviations > 0 ? `${r.deviations} ${r.deviations === 1 ? "punkt" : "punkter"} følges opp.` : "Alt var i orden."
        }\n\nMed vennlig hilsen`,
      });
      setInfo(sendtTekst(resultat, fil.navn));
    } catch (e) {
      setFeil(e instanceof Error ? e.message : "Noe gikk galt");
    } finally {
      setJobber(null);
    }
  }

  return (
    <div className="max-w-5xl space-y-5">
      {!utenTittel && <PageHeader title="Kontrollrapporter" />}
      <p className={"max-w-2xl text-muted" + (utenTittel ? "" : " -mt-3")}>
        Egenkontrollen dokumentert for hvert bygg. Last ned som PDF, eller send den til eieren. Eieren ser også rapportene på kundesiden.
      </p>
      <Segmenter
        etikett="Periode"
        valg={[
          { verdi: "30", navn: "30 dager" },
          { verdi: "kvartal", navn: "3 måneder" },
          { verdi: "ar", navn: "I år" },
        ]}
        verdi={valg}
        onVelg={setValg}
      />
      {liste.length > 0 && (
        <p className="tall text-sm text-muted">
          {liste.length} {liste.length === 1 ? "rapport" : "rapporter"} · {enheter} enheter kontrollert ·{" "}
          {apne ? <span className="text-crit">{apne} må følges opp</span> : "ingenting åpent"}
        </p>
      )}
      <ErrorText>{feil ?? rapporter.error?.message}</ErrorText>
      {info && <p className="rounded-control bg-accent-bg px-4 py-3 text-sm">{info}</p>}
      {rapporter.isPending ? (
        <Laster />
      ) : liste.length === 0 ? (
        <Empty>Ingen kontrollrunder i perioden. Rapportene lages av seg selv når noen har gått runden i appen.</Empty>
      ) : (
        <ul className="divide-y divide-line rounded-card bg-surface">
          {liste.map((r) => (
            <li key={r.round_id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <div className="min-w-0 flex-[1_1_240px]">
                <Link to="/steder/$id" params={{ id: r.site_id }} className="font-semibold hover:underline">
                  {r.site_name}
                </Link>
                <div className="text-sm text-muted">
                  {dato(r.started_at)}
                  {r.customer_name ? ` · ${r.customer_name}` : ""} · {r.checked} {r.checked === 1 ? "enhet" : "enheter"}
                </div>
              </div>
              <div className="w-40 shrink-0">
                {!r.finished_at ? (
                  <Badge tone="warn">Ikke avsluttet</Badge>
                ) : r.deviations > 0 ? (
                  <Badge tone="crit">{r.deviations} må følges opp</Badge>
                ) : (
                  <Badge tone="ok">Alt i orden</Badge>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <SecondaryButton disabled={!!jobber} onClick={() => gjor(r, "send")}>
                  {jobber === r.round_id + "send" ? "Lager …" : "Send"}
                </SecondaryButton>
                <TextButton disabled={!!jobber} onClick={() => gjor(r, "pdf")}>
                  PDF
                </TextButton>
                <TextButton disabled={!!jobber} onClick={() => gjor(r, "detaljert")} title="Med tegninger og alle enhetene med klokkeslett">
                  Detaljert
                </TextButton>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
