// Penger › Måneden: fra timer til regnskap i tre steg. Godkjenn timene, sjekk grunnlaget, send til regnskapet.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { fakturagrunnlagQuery } from "../../lib/drift";
import { orgQuery } from "../../lib/queries";
import { visKroner } from "../../lib/tekst";
import { godkjennTime, isoDato, timerQuery } from "../../lib/timer";
import { fakturagrunnlagCsv, send, sendtTekst } from "../../lib/verdi";
import { appRoute } from "../../router";
import { Badge, ErrorText, PageHeader, PrimaryButton, SecondaryButton } from "../../ui";
import { Segmenter } from "../../Velger";
import { SideFilter } from "../Toppmeny";

type Maaned = "forrige" | "denne";

function periode(v: Maaned) {
  const n = new Date();
  const m = n.getMonth() + (v === "forrige" ? -1 : 0);
  return { fra: isoDato(new Date(n.getFullYear(), m, 1)), til: isoDato(new Date(n.getFullYear(), m + 1, 0)) };
}
const navnPaa = (v: Maaned) => {
  const n = new Date();
  const t = new Intl.DateTimeFormat("nb-NO", { month: "long" }).format(new Date(n.getFullYear(), n.getMonth() + (v === "forrige" ? -1 : 0), 1));
  return t.charAt(0).toUpperCase() + t.slice(1);
};

function Steg({ nr, tittel, ferdig, children }: { nr: number; tittel: string; ferdig: boolean; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-card bg-surface px-5 py-4">
      <div className="flex items-center gap-3">
        <span className={"flex size-8 items-center justify-center rounded-full text-sm font-semibold " + (ferdig ? "bg-ok-bg text-ok" : "bg-raised text-muted")}>{ferdig ? "✓" : nr}</span>
        <h2 className="text-lg font-semibold">{tittel}</h2>
      </div>
      <div className="space-y-3 pl-11">{children}</div>
    </section>
  );
}

export function Maneden() {
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const har = (m: string) => !!org.data?.modules.some((x) => x.module === m && x.enabled);
  const timerPå = har("timer");
  const fakturaPå = har("sesongdrift");
  const [valgt, setValgt] = useState<Maaned>("forrige");
  const { fra, til } = periode(valgt);
  const qc = useQueryClient();
  const timer = useQuery({ ...timerQuery(fra, til), enabled: timerPå });
  const grunnlag = useQuery({ ...fakturagrunnlagQuery(fra, til), enabled: fakturaPå });
  const ikkeGodkjent = (timer.data ?? []).filter((t) => t.status !== "godkjent");
  const godkjenn = useMutation({
    meta: { melding: "Godkjent" },
    mutationFn: async () => {
      for (const t of ikkeGodkjent) await godkjennTime(t.id);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["timer"] }),
  });
  const [info, setInfo] = useState<string | null>(null);
  const sendRegnskap = useMutation({
    mutationFn: async () => {
      const fil = await fakturagrunnlagCsv(fra, til);
      return sendtTekst(
        await send(fil, {
          emne: `Fakturagrunnlag ${navnPaa(valgt)}`,
          tekst: `Hei,\n\nHer er fakturagrunnlaget for ${navnPaa(valgt).toLowerCase()}${grunnlag.data ? `, totalt ${visKroner(grunnlag.data.total_ore)} eks. mva` : ""}.\n\nMed vennlig hilsen`,
        }),
        fil.navn,
      );
    },
    onMutate: () => setInfo(null),
    onSuccess: setInfo,
  });

  const advarsler = [...new Set(grunnlag.data?.warnings ?? [])];
  const utenNummer = new Set((grunnlag.data?.lines ?? []).filter((l) => !l.customer_number).map((l) => l.customer_name)).size;
  const timerFerdig = !timerPå || (timer.isSuccess && ikkeGodkjent.length === 0);
  const sjekkFerdig = grunnlag.isSuccess && advarsler.length === 0 && utenNummer === 0;
  let nr = 0;

  return (
    <div className="max-w-3xl space-y-5">
      <PageHeader title="Måneden">
        <SideFilter />
      </PageHeader>
      <Segmenter
        etikett="Måned"
        valg={[
          { verdi: "forrige", navn: navnPaa("forrige") },
          { verdi: "denne", navn: navnPaa("denne") },
        ]}
        verdi={valgt}
        onVelg={setValgt}
      />
      <ErrorText>{timer.error?.message ?? grunnlag.error?.message ?? godkjenn.error?.message ?? sendRegnskap.error?.message}</ErrorText>

      {timerPå && (
        <Steg nr={++nr} tittel="Godkjenn timene" ferdig={timerFerdig}>
          {timer.isPending ? (
            <p className="text-sm text-muted">Henter timer …</p>
          ) : ikkeGodkjent.length === 0 ? (
            <p className="text-sm text-muted">Alle timene i {navnPaa(valgt).toLowerCase()} er godkjent.</p>
          ) : (
            <>
              <p className="text-sm text-muted">
                {ikkeGodkjent.length} {ikkeGodkjent.length === 1 ? "time venter" : "timer venter"} på godkjenning.
              </p>
              <div className="flex flex-wrap gap-3">
                <PrimaryButton className="px-6 sm:w-auto" disabled={godkjenn.isPending} onClick={() => godkjenn.mutate()}>
                  {godkjenn.isPending ? "Godkjenner …" : `Godkjenn alle (${ikkeGodkjent.length})`}
                </PrimaryButton>
                <Link to="/timer" className="inline-flex min-h-12 items-center rounded-control px-4 text-link hover:bg-raised">
                  Gå gjennom først
                </Link>
              </div>
            </>
          )}
        </Steg>
      )}

      {fakturaPå && (
        <>
          <Steg nr={++nr} tittel="Sjekk grunnlaget" ferdig={sjekkFerdig}>
            {grunnlag.isPending ? (
              <p className="text-sm text-muted">Henter grunnlaget …</p>
            ) : (
              <>
                <div className="tall text-3xl font-semibold tracking-tight">{visKroner(grunnlag.data?.total_ore ?? 0)}</div>
                <p className="text-sm text-muted">eks. mva · {new Set((grunnlag.data?.lines ?? []).map((l) => l.customer_id)).size} kunder</p>
                {advarsler.length > 0 && (
                  <ul className="list-disc space-y-1 pl-5 text-sm text-warn">
                    {advarsler.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                )}
                {utenNummer > 0 && <Badge tone="warn">{utenNummer} {utenNummer === 1 ? "kunde mangler" : "kunder mangler"} kundenummer</Badge>}
                {sjekkFerdig && <Badge tone="ok">Ingen ting å rette</Badge>}
                <div>
                  <Link to="/fakturagrunnlag" className="inline-flex min-h-12 items-center rounded-control text-link hover:underline">
                    Se alle linjene
                  </Link>
                </div>
              </>
            )}
          </Steg>
          <Steg nr={++nr} tittel="Send til regnskapet" ferdig={false}>
            {info && <p className="rounded-control bg-accent-bg px-4 py-3 text-sm">{info}</p>}
            <div className="flex flex-wrap gap-3">
              <PrimaryButton className="px-6 sm:w-auto" disabled={sendRegnskap.isPending || !grunnlag.data?.lines.length} onClick={() => sendRegnskap.mutate()}>
                {sendRegnskap.isPending ? "Lager …" : "Send til regnskapet"}
              </PrimaryButton>
              <Link to="/fakturagrunnlag" className="inline-flex min-h-12 items-center rounded-control px-4 text-link hover:bg-raised">
                PDF og CSV
              </Link>
            </div>
            {grunnlag.isSuccess && grunnlag.data.lines.length === 0 && <p className="text-sm text-muted">Ingenting å fakturere i {navnPaa(valgt).toLowerCase()}.</p>}
          </Steg>
        </>
      )}
      {!timerPå && !fakturaPå && <SecondaryButton disabled>Ingen moduler for penger er slått på.</SecondaryButton>}
    </div>
  );
}
