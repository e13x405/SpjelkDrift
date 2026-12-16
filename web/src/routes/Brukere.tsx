// Innstillinger > Brukere: hvem som er med i bedriften, invitasjoner med lenke, rolle og fjerning.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type FormEvent } from "react";
import type { Schemas } from "@spjelkdrift/api";
import { Ikon } from "../ikoner";
import { api } from "../lib/api";
import { krev, kunderQuery } from "../lib/drift";
import { rolleTekst } from "../lib/kjerne";
import { orgQuery } from "../lib/queries";
import { appRoute } from "../router";
import { Badge, Empty, ErrorText, Field, PageHeader, PrimaryButton, SecondaryButton, Switch, TextButton } from "../ui";
import { Velger } from "../Velger";

type Rolle = Schemas["Role"];
type Medlem = Schemas["Member"];

import { invitasjonerQuery, medlemmerQuery } from "../lib/brukere";
import { bekreft } from "../lib/bekreft";
import { kopier } from "../lib/kopier";

export { invitasjonerQuery, medlemmerQuery };

/** Rollene i den rekkefølgen de oftest brukes, med en kort forklaring. */
const roller: { verdi: Rolle; navn: string; hjelp: string }[] = [
  { verdi: "feltarbeider", navn: "Feltarbeider", hjelp: "Kjører turer, utfører oppgaver og melder avvik i appen." },
  { verdi: "driftsleder", navn: "Driftsleder", hjelp: "Planlegger, fordeler arbeid, godkjenner timer og ser alt." },
  { verdi: "kunde", navn: "Kunde", hjelp: "Ser egne steder og kan be om ekstra tur og sende melding." },
  { verdi: "leser", navn: "Leser", hjelp: "Kan se, men ikke endre." },
  { verdi: "administrator", navn: "Administrator", hjelp: "Som driftsleder, og styrer moduler, brukere og bedriften." },
];

const rolleNavn = (r: Rolle) => rolleTekst[r] ?? r;

export function Brukere() {
  const { me, orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const erAdmin = org.data?.role === "administrator";
  const medlemmer = useQuery(medlemmerQuery);
  const invitasjoner = useQuery(invitasjonerQuery);
  const [inviterer, setInviterer] = useState(false);
  const [sok, setSok] = useState("");
  const qc = useQueryClient();

  const trekk = useMutation({
    mutationFn: (id: string) => krev(api.DELETE("/api/org/invitasjoner/{id}", { params: { path: { id } } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["invitasjoner"] }),
  });

  const synlige = useMemo(() => {
    const ord = sok.trim().toLocaleLowerCase("nb");
    return (medlemmer.data ?? [])
      .filter((m) => !ord || `${m.name} ${m.email} ${m.customer_name ?? ""} ${rolleNavn(m.role)}`.toLocaleLowerCase("nb").includes(ord))
      .sort((a, b) => a.name.localeCompare(b.name, "nb"));
  }, [medlemmer.data, sok]);

  return (
    <div className="max-w-4xl space-y-5">
      <PageHeader title="Brukere">
        {!inviterer && (
          <PrimaryButton className="sm:w-auto" onClick={() => setInviterer(true)}>
            <span className="inline-flex items-center gap-2">
              <Ikon navn="pluss" />
              Ny bruker
            </span>
          </PrimaryButton>
        )}
      </PageHeader>

      {inviterer && <Inviter erAdmin={erAdmin} lukk={() => setInviterer(false)} />}

      {!!invitasjoner.data?.length && (
        <section className="space-y-2">
          <h2 className="font-semibold">Venter på svar</h2>
          <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface shadow-card">
            {invitasjoner.data.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{i.name || i.email}</div>
                  <div className="truncate text-sm text-muted">
                    {[i.name ? i.email : null, rolleNavn(i.role), i.customer_name, `gjelder til ${new Date(i.expires_at).toLocaleDateString("nb-NO", { day: "numeric", month: "short" })}`]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </div>
                <TextButton disabled={trekk.isPending} onClick={async () => (await bekreft({ tekst: "Trekke tilbake invitasjonen?", detalj: "Lenken slutter å virke.", ja: "Trekk tilbake" })) && trekk.mutate(i.id)}>
                  Trekk tilbake
                </TextButton>
              </li>
            ))}
          </ul>
          <ErrorText>{trekk.error?.message}</ErrorText>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="font-semibold">Med i bedriften</h2>
        {(medlemmer.data?.length ?? 0) > 8 && <Field label="Søk" value={sok} onChange={(e) => setSok(e.target.value)} placeholder="Navn, e-post, rolle eller kunde" />}
        <ErrorText>{medlemmer.error?.message}</ErrorText>
        <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface shadow-card">
          {synlige.map((m) => (
            <MedlemRad key={m.id} medlem={m} megSelv={m.id === me.user.id} erAdmin={erAdmin} />
          ))}
        </ul>
        {medlemmer.isSuccess && synlige.length === 0 && <Empty>Ingen treff.</Empty>}
      </section>
    </div>
  );
}

function MedlemRad({ medlem, megSelv, erAdmin }: { medlem: Medlem; megSelv: boolean; erAdmin: boolean }) {
  const qc = useQueryClient();
  const [apen, setApen] = useState(false);
  const [rolle, setRolle] = useState<Rolle>(medlem.role);
  const [kunde, setKunde] = useState(medlem.customer_id ?? "");
  const lagre = useMutation({
    mutationFn: () => krev(api.PUT("/api/org/medlemmer/{id}", { params: { path: { id: medlem.id } }, body: { role: rolle, customer_id: rolle === "kunde" ? kunde || null : null } })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["medlemmer"] });
      setApen(false);
    },
  });
  const fjern = useMutation({
    mutationFn: () => krev(api.DELETE("/api/org/medlemmer/{id}", { params: { path: { id: medlem.id } } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["medlemmer"] }),
  });
  const kanEndre = !megSelv && (erAdmin || medlem.role !== "administrator");
  const passordlenke = useMutation({
    mutationFn: () => krev(api.POST("/api/org/medlemmer/{id}/passordlenke", { params: { path: { id: medlem.id } } })),
  });
  const [kopiert, setKopiert] = useState(false);
  const lenke = passordlenke.data ? `${window.location.origin}/nytt-passord/${passordlenke.data.token}` : null;

  return (
    <li>
      <div className="flex flex-wrap items-center gap-3 px-4 py-2">
        <div className="min-h-12 min-w-0 flex-1 py-1">
          <div className="truncate font-semibold">
            {medlem.name}
            {megSelv && <span className="font-normal text-muted"> (deg)</span>}
          </div>
          <div className="truncate text-sm text-muted">{medlem.email}</div>
        </div>
        {medlem.disabled && <Badge tone="crit">Sperret</Badge>}
        <Badge tone={medlem.role === "kunde" ? "info" : "neutral"}>
          {rolleNavn(medlem.role)}
          {medlem.customer_name && ` · ${medlem.customer_name}`}
        </Badge>
        {kanEndre && !apen && <TextButton onClick={() => setApen(true)}>Endre</TextButton>}
      </div>
      {apen && (
        <div className="space-y-3 border-t border-line bg-raised/40 px-4 py-4">
          <RolleValg verdi={rolle} onVelg={setRolle} erAdmin={erAdmin} />
          {rolle === "kunde" && <KundeVelger verdi={kunde} onVelg={setKunde} />}
          <ErrorText>{lagre.error?.message ?? fjern.error?.message ?? passordlenke.error?.message}</ErrorText>
          {lenke ? (
            <div className="space-y-2 rounded-control border border-line bg-surface p-3">
              <p className="text-sm">
                Send lenken til <b>{medlem.name}</b>, for eksempel på SMS. Der velger personen nytt passord. Den virker én gang i 48 timer og vises bare nå.
              </p>
              <div className="flex flex-wrap gap-2">
                <input readOnly value={lenke} onFocus={(e) => e.target.select()} aria-label="Lenke for nytt passord" className="h-12 min-w-0 flex-[1_1_240px] rounded-control border border-line bg-surface px-3 text-sm" />
                <SecondaryButton
                  onClick={async () => {
                    setKopiert(await kopier(lenke));
                  }}
                >
                  <Ikon navn="kopier" />
                  {kopiert ? "Kopiert" : "Kopier"}
                </SecondaryButton>
              </div>
            </div>
          ) : (
            <TextButton
              disabled={passordlenke.isPending}
              onClick={async () =>
                (await bekreft({
                  tekst: `Lage lenke for nytt passord til ${medlem.name}?`,
                  detalj: "Personen blir logget ut overalt når det nye passordet er satt.",
                  ja: "Lag lenke",
                  farlig: false,
                })) && passordlenke.mutate()
              }
            >
              <Ikon navn="lenke" />
              Glemt passord? Lag lenke for nytt passord
            </TextButton>
          )}
          <div className="flex flex-wrap gap-3">
            <PrimaryButton className="px-6 sm:w-auto" disabled={lagre.isPending || (rolle === "kunde" && !kunde)} onClick={() => lagre.mutate()}>
              {lagre.isPending ? "Lagrer …" : "Lagre"}
            </PrimaryButton>
            <SecondaryButton onClick={() => setApen(false)}>Avbryt</SecondaryButton>
            <TextButton
              className="ml-auto !text-crit"
              disabled={fjern.isPending}
              onClick={async () => (await bekreft({ tekst: `Fjerne ${medlem.name} fra bedriften?`, detalj: "Personen mister tilgangen med en gang.", ja: "Fjern" })) && fjern.mutate()}
            >
              Fjern fra bedriften
            </TextButton>
          </div>
        </div>
      )}
    </li>
  );
}

function RolleValg({ verdi, onVelg, erAdmin }: { verdi: Rolle; onVelg: (r: Rolle) => void; erAdmin: boolean }) {
  const valg = roller.filter((r) => erAdmin || r.verdi !== "administrator");
  return (
    <fieldset>
      <legend className="mb-1 block text-sm text-muted">Rolle</legend>
      <div role="radiogroup" aria-label="Rolle" className="grid gap-2 sm:grid-cols-2">
        {valg.map((r) => {
          const pa = r.verdi === verdi;
          return (
            <button
              key={r.verdi}
              type="button"
              role="radio"
              aria-checked={pa}
              onClick={() => onVelg(r.verdi)}
              className={"min-h-12 rounded-control border px-3 py-2 text-left " + (pa ? "border-link bg-accent-bg font-medium text-link" : "border-line bg-surface hover:bg-raised")}
            >
              <div className="font-semibold">{r.navn}</div>
              <div className="text-sm text-muted">{r.hjelp}</div>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

function KundeVelger({ verdi, onVelg }: { verdi: string; onVelg: (id: string) => void }) {
  const kunder = useQuery(kunderQuery);
  const valg = useMemo(() => (kunder.data ?? []).filter((k) => !k.archived).map((k) => ({ id: k.id, navn: k.name, detalj: k.address ?? undefined })), [kunder.data]);
  return <Velger etikett="Kunde" husk="kunde" plassholder="Søk kunde" valg={valg} verdi={verdi} onVelg={onVelg} />;
}

/** Med `kunde` er rollen låst til kunde for den kunden (brukes fra kundesiden i appen). */
export function Inviter({ erAdmin, lukk, kunde: fastKunde }: { erAdmin: boolean; lukk: () => void; kunde?: { id: string; navn: string; epost?: string | null } }) {
  const qc = useQueryClient();
  const [epost, setEpost] = useState(fastKunde?.epost ?? "");
  const [navn, setNavn] = useState("");
  const [rolle, setRolle] = useState<Rolle>(fastKunde ? "kunde" : "feltarbeider");
  const [kunde, setKunde] = useState(fastKunde?.id ?? "");
  const [kopiert, setKopiert] = useState(false);
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const epostPa = !!org.data?.email_enabled;
  const [sendEpost, setSendEpost] = useState(true);
  const [maate, setMaate] = useState<"lenke" | "brukernavn">("lenke");
  const send = useMutation({
    mutationFn: () =>
      krev(
        api.POST("/api/org/invitasjoner", {
          body: { email: epost.trim(), name: navn.trim() || null, role: rolle, customer_id: rolle === "kunde" ? kunde || null : null, send_email: epostPa && sendEpost },
        }),
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["invitasjoner"] }),
  });
  const lenke = send.data ? `${window.location.origin}/invitasjon/${send.data.token}` : null;

  const sendInn = (e: FormEvent) => {
    e.preventDefault();
    send.mutate();
  };

  const nyInvitasjon = () => {
    send.reset();
    setEpost("");
    setNavn("");
    setKopiert(false);
  };

  return (
    <div className="space-y-4 rounded-card bg-surface shadow-card p-5">
      <h2 className="text-lg font-semibold">{fastKunde ? `Gi ${fastKunde.navn} tilgang til kundesiden` : "Legg til en person"}</h2>
      {fastKunde && !lenke && <p className="text-sm text-muted">Kunden ser stedene sine, når de sist ble brøytet, og kan be om ekstra tur eller sende en melding.</p>}
      {!lenke && (
        <div role="radiogroup" aria-label="Hvordan skal personen komme inn?" className="grid gap-2 sm:grid-cols-2">
          {(
            [
              { verdi: "lenke", navn: epostPa ? "Invitasjon på e-post eller lenke" : "Invitasjonslenke", hjelp: "Personen velger passord selv." },
              { verdi: "brukernavn", navn: "Brukernavn og midlertidig passord", hjelp: "Du gir personen innloggingen. Passordet byttes første gang." },
            ] as const
          ).map((v) => (
            <button
              key={v.verdi}
              type="button"
              role="radio"
              aria-checked={maate === v.verdi}
              onClick={() => setMaate(v.verdi)}
              className={"min-h-12 rounded-control border px-3 py-2 text-left " + (maate === v.verdi ? "border-link bg-accent-bg font-medium text-link" : "border-line bg-surface hover:bg-raised")}
            >
              <div className="font-semibold">{v.navn}</div>
              <div className="text-sm text-muted">{v.hjelp}</div>
            </button>
          ))}
        </div>
      )}
      {maate === "brukernavn" ? (
        <LagBruker erAdmin={erAdmin} lukk={lukk} fastKunde={fastKunde} />
      ) : lenke ? (
        <>
          {send.data!.email_sent ? (
            <p className="rounded-control bg-ok-bg px-3 py-2 text-ok">
              Invitasjonen er sendt på e-post til <b>{send.data!.invitation.email}</b>. Du kan også sende lenken selv, for eksempel på SMS.
            </p>
          ) : (
            <p>
              Send denne lenken til <b>{send.data!.invitation.name || send.data!.invitation.email}</b>, for eksempel på SMS eller e-post. Der lager personen passord og
              kommer rett inn. Lenken vises bare nå.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <input readOnly value={lenke} onFocus={(e) => e.target.select()} aria-label="Invitasjonslenke" className="h-12 min-w-0 flex-[1_1_240px] rounded-control border border-line bg-surface px-3 text-sm" />
            <SecondaryButton
              onClick={async () => {
                setKopiert(await kopier(lenke));
              }}
            >
              <Ikon navn="kopier" />
              {kopiert ? "Kopiert" : "Kopier"}
            </SecondaryButton>
          </div>
          <div className="flex gap-3">
            <SecondaryButton onClick={nyInvitasjon}>Inviter en til</SecondaryButton>
            <TextButton onClick={lukk}>Ferdig</TextButton>
          </div>
        </>
      ) : (
        <form onSubmit={sendInn} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="E-post" type="email" autoFocus required value={epost} onChange={(e) => setEpost(e.target.value)} />
            <Field label="Navn (valgfritt)" value={navn} onChange={(e) => setNavn(e.target.value)} />
          </div>
          {!fastKunde && <RolleValg verdi={rolle} onVelg={setRolle} erAdmin={erAdmin} />}
          {!fastKunde && rolle === "kunde" && <KundeVelger verdi={kunde} onVelg={setKunde} />}
          {epostPa && (
            <label className="flex items-center gap-2">
              <Switch checked={sendEpost} onChange={setSendEpost} label="Send invitasjonen på e-post" />
              Send invitasjonen på e-post
            </label>
          )}
          <ErrorText>{send.error?.message}</ErrorText>
          <div className="flex gap-3">
            <PrimaryButton type="submit" className="px-6 sm:w-auto" disabled={send.isPending || !epost.trim() || (rolle === "kunde" && !kunde)}>
              {send.isPending ? "Lager invitasjon …" : epostPa && sendEpost ? "Send invitasjon" : "Lag invitasjonslenke"}
            </PrimaryButton>
            <TextButton type="button" onClick={lukk}>
              Avbryt
            </TextButton>
          </div>
        </form>
      )}
    </div>
  );
}

/** Lager kontoen med en gang: brukernavn (eller e-post) og et midlertidig passord som lederen gir videre. */
function LagBruker({ erAdmin, lukk, fastKunde }: { erAdmin: boolean; lukk: () => void; fastKunde?: { id: string; navn: string; epost?: string | null } }) {
  const qc = useQueryClient();
  const [login, setLogin] = useState(fastKunde?.epost ?? "");
  const [navn, setNavn] = useState("");
  const [rolle, setRolle] = useState<Rolle>(fastKunde ? "kunde" : "feltarbeider");
  const [kunde, setKunde] = useState(fastKunde?.id ?? "");
  const [kopiert, setKopiert] = useState(false);
  const lag = useMutation({
    mutationFn: () =>
      krev(api.POST("/api/org/medlemmer", { body: { login: login.trim(), name: navn.trim(), role: rolle, customer_id: rolle === "kunde" ? kunde || null : null } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["medlemmer"] }),
  });
  const laget = lag.data;

  function sendInn(e: FormEvent) {
    e.preventDefault();
    lag.mutate();
  }

  function enTil() {
    lag.reset();
    setLogin("");
    setNavn("");
    setKopiert(false);
  }

  if (laget) {
    const tekst = `Innlogging til SpjelkDrift\nBrukernavn: ${laget.member.email}\nMidlertidig passord: ${laget.temp_password}\n${window.location.origin}`;
    return (
      <div className="space-y-4">
        <p>
          Kontoen til <b>{laget.member.name}</b> er klar. Gi personen brukernavnet og passordet, for eksempel på SMS. Passordet vises bare nå, og personen velger sitt
          eget første gang de logger inn.
        </p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-control border border-line bg-raised/40 p-4">
          <dt className="text-muted">Brukernavn</dt>
          <dd className="font-mono text-lg font-semibold break-all">{laget.member.email}</dd>
          <dt className="text-muted">Passord</dt>
          <dd className="font-mono text-lg font-semibold break-all">{laget.temp_password}</dd>
        </dl>
        <div className="flex flex-wrap gap-3">
          <SecondaryButton onClick={async () => setKopiert(await kopier(tekst))}>
            <Ikon navn="kopier" />
            {kopiert ? "Kopiert" : "Kopier innloggingen"}
          </SecondaryButton>
          <SecondaryButton onClick={enTil}>Lag en til</SecondaryButton>
          <TextButton onClick={lukk}>Ferdig</TextButton>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={sendInn} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Brukernavn eller e-post"
          placeholder="ola.nordmann"
          autoCapitalize="none"
          autoComplete="off"
          autoFocus
          required
          value={login}
          onChange={(e) => setLogin(e.target.value)}
        />
        <Field label="Navn" required value={navn} onChange={(e) => setNavn(e.target.value)} />
      </div>
      <p className="text-sm text-muted">Brukernavnet kan ha små bokstaver, tall, punktum og bindestrek.</p>
      {!fastKunde && <RolleValg verdi={rolle} onVelg={setRolle} erAdmin={erAdmin} />}
      {!fastKunde && rolle === "kunde" && <KundeVelger verdi={kunde} onVelg={setKunde} />}
      <ErrorText>{lag.error?.message}</ErrorText>
      <div className="flex gap-3">
        <PrimaryButton type="submit" className="px-6 sm:w-auto" disabled={lag.isPending || !login.trim() || !navn.trim() || (rolle === "kunde" && !kunde)}>
          {lag.isPending ? "Lager konto …" : "Lag konto"}
        </PrimaryButton>
        <TextButton type="button" onClick={lukk}>
          Avbryt
        </TextButton>
      </div>
    </form>
  );
}
