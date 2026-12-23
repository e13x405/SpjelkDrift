// Bedriften → Melding til kunden: av eller på for hele bedriften, og akkurat det kunden får.
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { krev } from "../lib/drift";
import { Card, ErrorText, Laster, Switch } from "../ui";
import { TurInnhold } from "./TurMelding";

export const kundemeldingQuery = queryOptions({
  queryKey: ["kundemelding"],
  queryFn: () => krev(api.GET("/api/sesongdrift/kundemelding")),
});

export function Kundemelding({ admin }: { admin: boolean }) {
  const queryClient = useQueryClient();
  const oppsett = useQuery(kundemeldingQuery);
  const lagre = useMutation({
    meta: { melding: (pa) => (pa ? "Kundene får melding når stedet er ferdig" : "Meldingen er slått av") },
    mutationFn: (enabled: boolean) => krev(api.PUT("/api/sesongdrift/kundemelding", { body: { enabled } })),
    onSuccess: (d) => queryClient.setQueryData(kundemeldingQuery.queryKey, d),
  });
  const d = oppsett.data;
  if (!d) return oppsett.isError ? <ErrorText>{oppsett.error.message}</ErrorText> : <Laster />;
  const pa = lagre.isPending ? !!lagre.variables : d.enabled;
  return (
    <>
      <Card>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold">Melding når stedet er ferdig</h2>
            <p className="mt-1 text-muted">
              {pa ? `På for ${d.customers === 1 ? "1 kunde" : `${d.customers} kunder`}.` : "Av. Ingen kunder får melding."} Du velger kundene på
              kundesiden.
            </p>
            {!d.email_enabled && (
              <p className="mt-2 text-sm text-warn">E-post er ikke satt opp på serveren. Bare kunder med innlogging får varsel, på telefonen.</p>
            )}
            {!admin && <p className="mt-2 text-sm text-muted">Bare administrator kan endre dette.</p>}
            <ErrorText>{lagre.error?.message}</ErrorText>
          </div>
          <Switch checked={pa} onChange={(v) => lagre.mutate(v)} label="Melding når stedet er ferdig" disabled={!admin || lagre.isPending} />
        </div>
        <ul className="mt-4 list-disc space-y-1 border-t border-line pt-4 pl-5 text-sm text-muted">
          <li>Kunden får én melding når alle stedene er ferdige, eller når turen er avsluttet.</li>
          <li>Den går ti minutter etter siste avkryssing, så sjåføren kan angre.</li>
          <li>Steder under «Bør sjekkes» blir aldri meldt ferdig.</li>
        </ul>
      </Card>
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <section aria-label="Eksempel på e-posten">
          <h3 className="mb-2 text-sm font-semibold text-muted">Eksempel: e-posten</h3>
          <div className="rounded-card bg-surface p-5">
            <div className="border-b border-line pb-3 font-semibold break-words">{d.example.subject}</div>
            <p className="pt-3 break-words whitespace-pre-line">{d.example.body}</p>
          </div>
        </section>
        <section aria-label="Eksempel på siden bak lenken">
          <h3 className="mb-2 text-sm font-semibold text-muted">Eksempel: siden bak lenken</h3>
          <div className="space-y-5 rounded-card border border-line bg-bg p-5">
            <TurInnhold d={d.example.page} />
          </div>
        </section>
      </div>
    </>
  );
}
