// Hurtiglenker på «I dag»: snarveier til andre systemer, for eksempel SD-anlegget. Bedriften kan ha felles lenker,
// og hver ansatt egne. Alt kan slås av og på, for hele bedriften (ledere) og for seg selv.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api } from "../../lib/api";
import { bekreft } from "../../lib/bekreft";
import { krev } from "../../lib/drift";
import { appRoute } from "../../router";
import { Card, ErrorText, Field, PrimaryButton, Switch, TextButton } from "../../ui";

const nokkel = (orgId: string) => ["hurtiglenker", orgId];

export function Hurtiglenker() {
  const { orgId } = appRoute.useRouteContext();
  const qc = useQueryClient();
  const org = orgId ?? "";
  const data = useQuery({
    queryKey: nokkel(org),
    queryFn: () => krev(api.GET("/api/hurtiglenker")),
    enabled: !!orgId,
    retry: false,
  });
  const [redigerer, setRedigerer] = useState(false);
  const [navn, setNavn] = useState("");
  const [adresse, setAdresse] = useState("");
  const [felles, setFelles] = useState(false);
  const [feil, setFeil] = useState("");

  const ferdig = () => qc.invalidateQueries({ queryKey: nokkel(org) });
  const lag = useMutation({
    meta: { melding: "Lenken er lagt til" },
    mutationFn: () => krev(api.POST("/api/hurtiglenker", { body: { label: navn, url: adresse, shared: felles } })),
    onSuccess: () => {
      setNavn("");
      setAdresse("");
      setFeil("");
      void ferdig();
    },
    onError: (e) => setFeil(e.message),
  });
  const slett = useMutation({
    meta: { melding: "Lenken er fjernet" },
    mutationFn: (id: string) => krev(api.DELETE("/api/hurtiglenker/{id}", { params: { path: { id } } })),
    onSuccess: () => void ferdig(),
  });
  const innstilling = useMutation({
    mutationFn: (body: { org_enabled?: boolean; me_enabled?: boolean }) =>
      krev(api.PUT("/api/hurtiglenker/innstillinger", { body })),
    onSuccess: () => void ferdig(),
  });

  const d = data.data;
  if (!d) return null;
  const admin = d.can_manage; // ledere lager felles lenker og slår av for bedriften

  // Av: ingenting på siden, bare en liten vei tilbake.
  if (!d.org_enabled || !d.me_enabled) {
    if (!d.org_enabled && !admin) return null;
    return (
      <div>
        <TextButton onClick={() => innstilling.mutate(d.org_enabled ? { me_enabled: true } : { org_enabled: true, me_enabled: true })}>
          Slå på hurtiglenker
        </TextButton>
      </div>
    );
  }

  function send(e: FormEvent) {
    e.preventDefault();
    setFeil("");
    lag.mutate();
  }

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-lg font-semibold">Hurtiglenker</h2>
        <TextButton onClick={() => setRedigerer(!redigerer)}>{redigerer ? "Ferdig" : "Endre"}</TextButton>
      </div>
      {d.links.length === 0 && !redigerer && (
        <p className="text-sm text-muted">Legg til en snarvei, for eksempel til SD-anlegget.</p>
      )}
      <ul className="mt-2 flex flex-wrap gap-2">
        {d.links.map((l) => (
          <li key={l.id} className="flex items-center">
            <a
              href={l.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-12 items-center rounded-control border border-line bg-bg px-4 font-medium text-text hover:bg-raised"
            >
              {l.label}
            </a>
            {redigerer && (l.shared ? admin : true) && (
              <TextButton
                aria-label={`Fjern ${l.label}`}
                onClick={async () => {
                  if (await bekreft({ tekst: `Fjerne «${l.label}»?`, detalj: l.shared ? "Lenken forsvinner for alle i bedriften." : undefined, ja: "Fjern" }))
                    slett.mutate(l.id);
                }}
              >
                Fjern
              </TextButton>
            )}
            {redigerer && l.shared && <span className="ml-1 text-xs text-muted">felles</span>}
          </li>
        ))}
      </ul>
      {redigerer && (
        <div className="mt-4 space-y-4 border-t border-line pt-4">
          <form onSubmit={send} className="space-y-3">
            <Field label="Navn" value={navn} maxLength={60} placeholder="SD-anlegg" onChange={(e) => setNavn(e.target.value)} required />
            <Field label="Adresse" type="url" value={adresse} placeholder="https://" onChange={(e) => setAdresse(e.target.value)} required />
            {admin && (
              <label className="flex items-center gap-3 text-sm">
                <Switch checked={felles} onChange={setFelles} label="Vis for alle i bedriften" />
                Vis for alle i bedriften
              </label>
            )}
            <ErrorText>{feil}</ErrorText>
            <PrimaryButton type="submit" disabled={lag.isPending}>
              Legg til lenke
            </PrimaryButton>
          </form>
          <div className="space-y-1 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span>Vis hurtiglenker for meg</span>
              <Switch checked={d.me_enabled} onChange={(v) => innstilling.mutate({ me_enabled: v })} label="Vis hurtiglenker for meg" />
            </div>
            {d.can_manage && (
              <div className="flex items-center justify-between gap-3">
                <span>Vis hurtiglenker for hele bedriften</span>
                <Switch
                  checked={d.org_enabled}
                  onChange={(v) => innstilling.mutate({ org_enabled: v })}
                  label="Vis hurtiglenker for hele bedriften"
                />
              </div>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
