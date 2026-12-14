import type { Schemas } from "@spjelkdrift/api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, supportStore } from "../../lib/api";
import { Badge, Card, ErrorText, PrimaryButton } from "../../ui";

type Lead = Schemas["LeadDto"];
type LeadStatus = Schemas["LeadStatus"];
type Org = Schemas["OrgOverview"];
type OrgStatus = Schemas["OrgStatus"];

const LEAD_STATUS: { verdi: LeadStatus; tekst: string }[] = [
  { verdi: "ny", tekst: "Ny" },
  { verdi: "kontaktet", tekst: "Kontaktet" },
  { verdi: "demo_avtalt", tekst: "Demo avtalt" },
  { verdi: "demo_holdt", tekst: "Demo holdt" },
  { verdi: "prove", tekst: "Prøver" },
  { verdi: "kunde", tekst: "Kunde" },
  { verdi: "tapt", tekst: "Tapt" },
];

const ORG_STATUS: { verdi: OrgStatus; tekst: string }[] = [
  { verdi: "prove", tekst: "Prøveperiode" },
  { verdi: "kunde", tekst: "Kunde" },
  { verdi: "avsluttet", tekst: "Avsluttet" },
];

const FORERE: Record<string, string> = {
  "1-5": "1–5 førere",
  "6-25": "6–25 førere",
  "over-25": "over 25 førere",
  kommune: "kommune",
};

const dato = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleDateString("nb-NO", { day: "numeric", month: "short", year: "numeric" }) : "–";
const idag = () => new Date().toISOString().slice(0, 10);

export function Plattform() {
  const leads = useQuery({
    queryKey: ["plattform", "leads"],
    queryFn: async () => {
      const { data, error } = await api.GET("/api/plattform/leads");
      if (!data) throw new Error(error?.message ?? "Kunne ikke hente leads");
      return data;
    },
    refetchInterval: 60_000,
  });
  const orgs = useQuery({
    queryKey: ["plattform", "orgs"],
    queryFn: async () => {
      const { data, error } = await api.GET("/api/plattform/organisasjoner");
      if (!data) throw new Error(error?.message ?? "Kunne ikke hente kundene");
      return data;
    },
  });

  const nye = leads.data?.filter((l) => l.status === "ny").length ?? 0;
  const forfalt =
    leads.data?.filter((l) => l.neste_oppfolging && l.neste_oppfolging <= idag() && !["kunde", "tapt"].includes(l.status))
      .length ?? 0;
  const prover = orgs.data?.filter((o) => o.status === "prove").length ?? 0;
  const kunder = orgs.data?.filter((o) => o.status === "kunde").length ?? 0;

  return (
    <div className="max-w-5xl space-y-6">
      <h1 className="text-2xl font-semibold">Driftsdashbord</h1>
      <ErrorText>{leads.error?.message ?? orgs.error?.message}</ErrorText>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tall tekst="Nye demoforespørsler" verdi={nye} varsle={nye > 0} />
        <Tall tekst="Oppfølging i dag" verdi={forfalt} varsle={forfalt > 0} />
        <Tall tekst="I prøveperiode" verdi={prover} />
        <Tall tekst="Betalende kunder" verdi={kunder} />
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Demoforespørsler</h2>
        {leads.data?.length === 0 && (
          <Card>
            <p className="text-muted">Ingen ennå. De dukker opp her når noen bruker «Book demo» på nettsiden.</p>
          </Card>
        )}
        {/* Bare den øverste er åpen, så skjermen har én hovedhandling. */}
        {leads.data?.map((l, i) => (
          <LeadKort key={l.id} lead={l} orgs={orgs.data ?? []} apenFraStart={i === 0 && l.status === "ny"} />
        ))}
      </section>

      <Drift />

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Kunder</h2>
        <Card>
          {orgs.data?.length ? (
            <ul className="divide-y divide-line">
              {orgs.data.map((o) => <OrgRad key={o.id} org={o} />)}
            </ul>
          ) : (
            <p className="text-muted">Ingen kundeorganisasjoner ennå.</p>
          )}
        </Card>
      </section>
    </div>
  );
}

function Tall({ tekst, verdi, varsle }: { tekst: string; verdi: number; varsle?: boolean }) {
  return (
    <div className={"rounded-card border p-4 " + (varsle ? "border-warn bg-warn-bg" : "border-line bg-surface")}>
      <div className="tall text-3xl font-semibold">{verdi}</div>
      <div className="text-sm text-muted">{tekst}</div>
    </div>
  );
}

function LeadKort({ lead, orgs, apenFraStart }: { lead: Lead; orgs: Org[]; apenFraStart: boolean }) {
  const queryClient = useQueryClient();
  const [apen, setApen] = useState(apenFraStart);
  const [status, setStatus] = useState<LeadStatus>(lead.status);
  const [notat, setNotat] = useState(lead.notat ?? "");
  const [oppfolging, setOppfolging] = useState(lead.neste_oppfolging ?? "");
  const [orgId, setOrgId] = useState(lead.organisasjon_id ?? "");

  const lagre = useMutation({
    mutationFn: async () => {
      const { data, error } = await api.PUT("/api/plattform/leads/{id}", {
        params: { path: { id: lead.id } },
        body: { status, notat: notat || null, neste_oppfolging: oppfolging || null, organisasjon_id: orgId || null },
      });
      if (!data) throw new Error(error?.message ?? "Kunne ikke lagre");
      return data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["plattform", "leads"] }),
  });

  const statusTekst = LEAD_STATUS.find((s) => s.verdi === lead.status)?.tekst;

  return (
    <Card>
      <button onClick={() => setApen(!apen)} className="flex min-h-12 w-full flex-wrap items-center gap-x-3 text-left">
        <span className="font-semibold">{lead.firma}</span>
        <span className="text-muted">{lead.navn}</span>
        {lead.forere && <span className="text-muted">· {FORERE[lead.forere] ?? lead.forere}</span>}
        <span
          className={
            "ml-auto rounded-control px-3 py-1 text-sm " +
            (lead.status === "ny" ? "bg-warn-bg text-warn" : lead.status === "kunde" ? "bg-ok-bg text-ok" : "bg-raised")
          }
        >
          {statusTekst}
        </span>
      </button>
      {apen && (
        <div className="mt-3 space-y-4 border-t border-line pt-4">
          <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted">Telefon</dt>
            <dd>
              <a className="text-link underline" href={`tel:${lead.tlf.replace(/\s/g, "")}`}>
                {lead.tlf}
              </a>
            </dd>
            {lead.epost && (
              <>
                <dt className="text-muted">E-post</dt>
                <dd>
                  <a className="text-link underline" href={`mailto:${lead.epost}`}>
                    {lead.epost}
                  </a>
                </dd>
              </>
            )}
            <dt className="text-muted">Mottatt</dt>
            <dd>
              {dato(lead.opprettet)} fra {lead.kilde}
            </dd>
            {lead.melding && (
              <>
                <dt className="text-muted">Bruker i dag</dt>
                <dd className="whitespace-pre-wrap">{lead.melding}</dd>
              </>
            )}
          </dl>

          <div className="grid gap-3 sm:grid-cols-2">
            <Velg label="Status" value={status} onChange={(v) => setStatus(v as LeadStatus)}>
              {LEAD_STATUS.map((s) => (
                <option key={s.verdi} value={s.verdi}>
                  {s.tekst}
                </option>
              ))}
            </Velg>
            <label className="block">
              <span className="mb-1 block text-sm text-muted">Neste oppfølging</span>
              <input
                type="date"
                value={oppfolging}
                onChange={(e) => setOppfolging(e.target.value)}
                className="h-12 w-full rounded-control border border-line bg-surface px-4 text-text"
              />
            </label>
            {(status === "prove" || status === "kunde") && (
              <Velg label="Kundeorganisasjon" value={orgId} onChange={setOrgId}>
                <option value="">Ikke koblet</option>
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.navn}
                  </option>
                ))}
              </Velg>
            )}
          </div>
          <label className="block">
            <span className="mb-1 block text-sm text-muted">Notat</span>
            <textarea
              value={notat}
              onChange={(e) => setNotat(e.target.value)}
              rows={3}
              className="w-full rounded-control border border-line bg-surface p-3 text-text"
            />
          </label>
          <ErrorText>{lagre.error?.message}</ErrorText>
          <PrimaryButton onClick={() => lagre.mutate()} disabled={lagre.isPending} className="sm:w-auto">
            Lagre
          </PrimaryButton>
        </div>
      )}
    </Card>
  );
}

function OrgRad({ org }: { org: Org }) {
  const queryClient = useQueryClient();
  const endre = useMutation({
    mutationFn: async (body: { status: OrgStatus; prove_slutter: string | null }) => {
      const { error } = await api.PUT("/api/plattform/organisasjoner/{id}", { params: { path: { id: org.id } }, body });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["plattform", "orgs"] }),
  });

  function apne(mode: "les" | "endre") {
    supportStore.set({ orgId: org.id, orgName: org.navn, mode });
    queryClient.removeQueries({ queryKey: ["org"] });
    window.location.assign("/");
  }

  const proveDato = org.prove_slutter?.slice(0, 10) ?? "";

  return (
    <li className="grid gap-3 py-3 md:grid-cols-[1fr_auto_auto] md:items-center">
      <div>
        <div className="font-semibold">{org.navn}</div>
        <div className="text-sm text-muted">
          {org.brukere} {org.brukere === 1 ? "bruker" : "brukere"} · sist aktiv {dato(org.sist_aktiv)} · opprettet {dato(org.opprettet)}
        </div>
        <ErrorText>{endre.error?.message}</ErrorText>
      </div>
      <div className="flex gap-2">
        <select
          aria-label="Status"
          value={org.status}
          onChange={(e) => endre.mutate({ status: e.target.value as OrgStatus, prove_slutter: org.prove_slutter ?? null })}
          className="h-12 rounded-control border border-line bg-surface px-3 text-text"
        >
          {ORG_STATUS.map((s) => (
            <option key={s.verdi} value={s.verdi}>
              {s.tekst}
            </option>
          ))}
        </select>
        {org.status === "prove" && (
          <input
            type="date"
            aria-label="Prøveperioden slutter"
            value={proveDato}
            onChange={(e) =>
              endre.mutate({
                status: org.status,
                prove_slutter: e.target.value ? new Date(`${e.target.value}T23:59:00`).toISOString() : null,
              })
            }
            className="h-12 rounded-control border border-line bg-surface px-3 text-text"
          />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {org.support_til ? (
          <>
            <span className="text-muted">Support til {dato(org.support_til)}</span>
            <button onClick={() => apne("les")} className="min-h-12 rounded-control border border-line px-4 font-medium">
              Se
            </button>
            {org.support_kan_endre && (
              <button
                onClick={() => apne("endre")}
                className="min-h-12 rounded-control border border-warn px-4 font-medium text-warn"
              >
                Endre
              </button>
            )}
          </>
        ) : (
          <span className="text-muted">Ingen support-tilgang</span>
        )}
      </div>
    </li>
  );
}

function Velg({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm text-muted">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-12 w-full rounded-control border border-line bg-surface px-3 text-text"
      >
        {children}
      </select>
    </label>
  );
}

const JOBBNAVN: Record<string, string> = {
  push: "Push",
  epost: "E-post",
};

const storrelse = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);
const tidspunkt = (iso: string) => new Date(iso).toLocaleString("nb-NO", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Jobbkøen (push, e-post, påminnelser) og databasen: ser jeg noe som feiler uten å logge inn på serveren? */
function Drift() {
  const drift = useQuery({
    queryKey: ["plattform", "drift"],
    queryFn: async () => {
      const { data, error } = await api.GET("/api/plattform/drift");
      if (!data) throw new Error(error?.message ?? "Kunne ikke hente driftsstatus");
      return data;
    },
    refetchInterval: 60_000,
  });
  const d = drift.data;
  // Eldste klare jobb mer enn 5 minutter gammel: arbeideren henger trolig.
  const henger = !!d?.oldest_ready_at && Date.now() - new Date(d.oldest_ready_at).getTime() > 5 * 60_000;
  const dode = d?.failed.filter((f) => f.dead).length ?? 0;
  const ferdige = d?.done_24h.reduce((sum, k) => sum + k.done, 0) ?? 0;
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">Drift</h2>
      <ErrorText>{drift.error?.message}</ErrorText>
      {d && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tall tekst="Jobber i kø" verdi={d.jobs_waiting} varsle={henger} />
            <Tall tekst="Ferdige siste døgn" verdi={ferdige} />
            <Tall tekst="Feiler nå" verdi={d.failed.length} varsle={d.failed.length > 0} />
            <div className="rounded-card border border-line bg-surface p-4">
              <div className="tall text-3xl font-semibold">{storrelse(d.database_bytes)}</div>
              <div className="text-sm text-muted">Databasen</div>
            </div>
          </div>
          {henger && (
            <p className="rounded-card bg-crit-bg px-4 py-3 text-crit">
              Eldste klare jobb har ventet siden {tidspunkt(d.oldest_ready_at!)}. Arbeideren i serveren henger trolig; start serveren på nytt.
            </p>
          )}
          {d.done_24h.length > 0 && (
            <p className="text-sm text-muted">
              Siste døgn: {d.done_24h.map((k) => `${JOBBNAVN[k.kind] ?? k.kind.replaceAll("_", " ")} ${k.done}`).join(" · ")}
            </p>
          )}
          {d.failed.length > 0 && (
            <Card>
              <div className="mb-2 font-semibold">
                Jobber som feiler{dode > 0 && <span className="font-normal text-muted"> · {dode} gitt opp</span>}
              </div>
              <ul className="divide-y divide-line text-sm">
                {d.failed.map((f) => (
                  <li key={f.id} className="py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">{JOBBNAVN[f.kind] ?? f.kind.replaceAll("_", " ")}</span>
                      <span className="flex items-center gap-2 text-muted">
                        {f.attempts} forsøk · {tidspunkt(f.run_at)}
                        {f.dead ? <Badge tone="crit">Gitt opp</Badge> : <Badge tone="warn">Prøves igjen</Badge>}
                      </span>
                    </div>
                    {f.last_error && <p className="mt-1 font-mono text-xs break-words text-muted">{f.last_error}</p>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </section>
  );
}
