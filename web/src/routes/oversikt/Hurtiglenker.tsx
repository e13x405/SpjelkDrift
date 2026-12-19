// Hurtiglenker: på «I dag» som små ikonknapper, redigeres under Innstillinger › Min konto. Snarveier til andre systemer, for eksempel SD-anlegget. Bedriften kan ha felles lenker,
// og hver ansatt egne. Alt kan slås av og på, for hele bedriften (ledere) og for seg selv.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api } from "../../lib/api";
import { bekreft } from "../../lib/bekreft";
import { krev } from "../../lib/drift";
import { appRoute } from "../../router";
import { Ikon } from "../../ikoner";
import { Card, ErrorText, Field, PrimaryButton, Switch, TextButton } from "../../ui";

const nokkel = (orgId: string) => ["hurtiglenker", orgId];

/** Legger på https:// når adressen står uten, men lar http:// stå. */
export function medProtokoll(a: string) {
  const t = a.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`;
}

function useHurtiglenker() {
  const { orgId } = appRoute.useRouteContext();
  const data = useQuery({
    queryKey: nokkel(orgId ?? ""),
    queryFn: () => krev(api.GET("/api/hurtiglenker")),
    enabled: !!orgId,
    retry: false,
  });
  return { orgId: orgId ?? "", data: data.data };
}

/** På «I dag»: bare små knapper, ingen ramme og ingen redigering. */
export function Hurtiglenker() {
  const { data: d } = useHurtiglenker();
  if (!d || !d.org_enabled || !d.me_enabled || d.links.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-2" aria-label="Hurtiglenker">
      {d.links.map((l) => (
        <li key={l.id}>
          <a
            href={l.url}
            target="_blank"
            rel="noopener noreferrer"
            title={l.label}
            className="group flex w-16 flex-col items-center gap-1 rounded-control py-1 text-text"
          >
            <span className="grid size-12 place-items-center rounded-control border border-line bg-bg font-semibold group-hover:bg-raised">
              {l.label.trim().charAt(0).toUpperCase() || <Ikon navn="lenke" />}
            </span>
            <span className="w-full truncate text-center text-xs text-muted">{l.label}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Redigering av hurtiglenker, under Min konto. */
export function HurtiglenkerRediger() {
  const { orgId: org, data: d } = useHurtiglenker();
  const qc = useQueryClient();
  const [navn, setNavn] = useState("");
  const [adresse, setAdresse] = useState("");
  const [felles, setFelles] = useState(false);
  const [feil, setFeil] = useState("");

  const ferdig = () => qc.invalidateQueries({ queryKey: nokkel(org) });
  const lag = useMutation({
    meta: { melding: "Lenken er lagt til" },
    mutationFn: () => krev(api.POST("/api/hurtiglenker", { body: { label: navn, url: medProtokoll(adresse), shared: felles } })),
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

  if (!d) return null;
  if (!d.org_enabled && !d.can_manage) return null;
  const admin = d.can_manage; // ledere lager felles lenker og slår av for bedriften

  function send(e: FormEvent) {
    e.preventDefault();
    setFeil("");
    lag.mutate();
  }

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-lg font-semibold">Hurtiglenker</h2>
      </div>
      {d.links.length === 0 && (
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
            {(l.shared ? admin : true) && (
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
            {l.shared && <span className="ml-1 text-xs text-muted">felles</span>}
          </li>
        ))}
      </ul>
      {(
        <div className="mt-4 space-y-4 border-t border-line pt-4">
          <form onSubmit={send} className="space-y-3">
            <Field label="Navn" value={navn} maxLength={60} placeholder="SD-anlegg" onChange={(e) => setNavn(e.target.value)} required />
            <Field label="Adresse" type="text" inputMode="url" autoCapitalize="none" value={adresse} placeholder="sd.firma.no" onChange={(e) => setAdresse(e.target.value)} required />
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
