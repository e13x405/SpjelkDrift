// Min konto: hvem jeg er, oppgaver i kalenderen og bytte av passord.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api, orgStore } from "../lib/api";
import { krev } from "../lib/drift";
import { rolleTekst } from "../lib/kjerne";
import { appRoute } from "../router";
import { useNavigate } from "@tanstack/react-router";
import { Card, ErrorText, Field, PageHeader, PrimaryButton, Rutenett, SecondaryButton, TextButton } from "../ui";
import { bekreft } from "../lib/bekreft";
import { Ikon } from "../ikoner";
import { kopier } from "../lib/kopier";
import { HurtiglenkerRediger } from "./oversikt/Hurtiglenker";

const MIN = 8;

export function Konto() {
  const { me } = appRoute.useRouteContext();
  const navigate = useNavigate();
  const qc = useQueryClient();
  async function loggUt() {
    await api.POST("/api/auth/logout");
    orgStore.clear();
    qc.clear();
    navigate({ to: "/logg-inn" });
  }
  return (
    <div className="space-y-5">
      <PageHeader over="Innstillinger" title="Min konto">
        <SecondaryButton onClick={loggUt}>
          <Ikon navn="loggut" />
          Logg ut
        </SecondaryButton>
      </PageHeader>
      <Rutenett min="24rem">
        <Card>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            <dt className="text-muted">Navn</dt>
            <dd className="min-w-0 break-words">{me.user.name}</dd>
            <dt className="text-muted">E-post</dt>
            <dd className="min-w-0 break-words">{me.user.email}</dd>
            {me.organizations.map((o) => (
              <div key={o.organization_id} className="contents">
                <dt className="text-muted">Bedrift</dt>
                <dd className="min-w-0 break-words">
                  {o.organization_name} <span className="text-muted">· {rolleTekst[o.role] ?? o.role}</span>
                </dd>
              </div>
            ))}
          </dl>
        </Card>
        {me.organizations.some((o) => o.role !== "kunde") && <Kalender />}
        {me.organizations.some((o) => o.role !== "kunde") && <HurtiglenkerRediger />}
        <ByttPassord />
        <SlettKonto />
      </Rutenett>
    </div>
  );
}

function ByttPassord() {
  const [naa, setNaa] = useState("");
  const [nytt, setNytt] = useState("");
  const [igjen, setIgjen] = useState("");
  const bytt = useMutation({
    meta: { melding: "Passordet er byttet" },
    mutationFn: () => krev(api.PUT("/api/me/passord", { body: { current: naa, new: nytt } })),
    onSuccess: () => {
      setNaa("");
      setNytt("");
      setIgjen("");
    },
  });
  const forKort = nytt.length > 0 && nytt.length < MIN;
  const ulike = igjen.length > 0 && igjen !== nytt;
  const kan = !!naa && nytt.length >= MIN && nytt === igjen && !bytt.isPending;

  function send(e: FormEvent) {
    e.preventDefault();
    if (kan) bytt.mutate();
  }

  return (
    <Card>
      <form onSubmit={send} className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold">Bytt passord</h2>
          <p className="text-sm text-muted">Du blir logget ut på andre enheter, men ikke her.</p>
        </div>
        <Field label="Passordet du har nå" type="password" autoComplete="current-password" value={naa} onChange={(e) => setNaa(e.target.value)} required />
        <Field label={`Nytt passord (minst ${MIN} tegn)`} type="password" autoComplete="new-password" value={nytt} onChange={(e) => setNytt(e.target.value)} required />
        <Field label="Nytt passord en gang til" type="password" autoComplete="new-password" value={igjen} onChange={(e) => setIgjen(e.target.value)} required />
        <ErrorText>{bytt.error?.message ?? (forKort ? `Passordet må ha minst ${MIN} tegn.` : ulike ? "Passordene er ikke like." : null)}</ErrorText>
        <PrimaryButton type="submit" className="sm:w-auto sm:px-8" disabled={!kan}>
          {bytt.isPending ? "Bytter …" : "Bytt passord"}
        </PrimaryButton>
      </form>
    </Card>
  );
}

const kalenderQuery = { queryKey: ["kalender"], queryFn: () => krev(api.GET("/api/kalender")), retry: false };
const dato = (iso: string) => new Date(iso).toLocaleString("nb-NO", { dateStyle: "medium", timeStyle: "short" });

/** Abonnement på mine oppgaver i Kalender (iPhone), Outlook eller Google. Lenken vises bare én gang. */
function Kalender() {
  const qc = useQueryClient();
  const status = useQuery(kalenderQuery);
  const [lenke, setLenke] = useState<{ url: string; webcal: string } | null>(null);
  const [kopiert, setKopiert] = useState(false);
  const lag = useMutation({
    mutationFn: () => krev(api.POST("/api/kalender")),
    onSuccess: (r) => {
      const url = r.url ?? new URL(r.path, window.location.origin).toString();
      setLenke({ url, webcal: r.webcal_url ?? url.replace(/^https?:/, "webcal:") });
      setKopiert(false);
      void qc.invalidateQueries({ queryKey: ["kalender"] });
    },
  });
  const stopp = useMutation({
    meta: { melding: "Kalenderlenken er stoppet" },
    mutationFn: () => krev(api.DELETE("/api/kalender")),
    onSuccess: () => {
      setLenke(null);
      void qc.invalidateQueries({ queryKey: ["kalender"] });
    },
  });
  const aktiv = status.data?.active;

  async function nyLenke() {
    if (aktiv && !(await bekreft({ tekst: "Lage ny lenke?", detalj: "Den gamle lenken slutter å virke, så kalendere som bruker den, må legges inn på nytt.", ja: "Lag ny lenke" }))) return;
    lag.mutate();
  }

  return (
    <Card>
      <h2 className="mb-1 text-lg font-semibold">Oppgaver i kalenderen</h2>
      <p className="mb-3 text-sm text-muted">
        Få oppgavene dine med frist inn i Kalender på iPhone, Outlook eller Google Kalender. Kalenderen henter endringer selv.
      </p>
      {aktiv && !lenke && (
        <p className="mb-3 text-sm">
          Lenken er i bruk{status.data?.last_opened_at ? `, sist hentet ${dato(status.data.last_opened_at)}` : ", men ingen kalender har hentet den ennå"}.
        </p>
      )}
      {lenke ? (
        <div className="space-y-3">
          <p className="text-sm">Lenken vises bare nå. Den gir tilgang til oppgavene dine, så ikke del den.</p>
          <div className="rounded-control bg-raised p-3 font-mono text-sm break-all">{lenke.url}</div>
          <div className="flex flex-wrap gap-2">
            <a href={lenke.webcal} className="inline-flex h-14 items-center rounded-control bg-action px-5 font-semibold text-on-action">
              Åpne i kalenderen
            </a>
            <SecondaryButton
              className="h-14"
              onClick={async () => {
                setKopiert(await kopier(lenke.url));
              }}
            >
              {kopiert ? "Kopiert" : "Kopier lenke"}
            </SecondaryButton>
          </div>
          <p className="text-sm text-muted">Google Kalender: Andre kalendere → Fra URL, og lim inn lenken.</p>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <SecondaryButton onClick={nyLenke} disabled={lag.isPending || status.isPending}>
            {aktiv ? "Lag ny lenke" : "Legg oppgavene i kalenderen"}
          </SecondaryButton>
          {aktiv && (
            <TextButton onClick={() => stopp.mutate()} disabled={stopp.isPending}>
              Stopp lenken
            </TextButton>
          )}
        </div>
      )}
      <ErrorText>{status.error?.message ?? lag.error?.message ?? stopp.error?.message}</ErrorText>
    </Card>
  );
}

/** Slett egen konto: navnet og e-posten fjernes, og man tas ut av alle bedrifter. Det man har gjort, står igjen uten navn. */
function SlettKonto() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [apen, setApen] = useState(false);
  const [passord, setPassord] = useState("");
  const slett = useMutation({
    mutationFn: () => krev(api.POST("/api/me/slett", { body: { password: passord } })),
    onSuccess: () => {
      orgStore.clear();
      qc.clear();
      navigate({ to: "/logg-inn" });
    },
  });
  if (!apen)
    return (
      <div className="px-1">
        <TextButton onClick={() => setApen(true)}>Slett kontoen min</TextButton>
      </div>
    );
  return (
    <Card>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (passord && (await bekreft({ tekst: "Slette kontoen din?", detalj: "Dette kan ikke angres.", ja: "Slett kontoen" }))) slett.mutate();
        }}
      >
        <div>
          <h2 className="text-lg font-semibold">Slett kontoen min</h2>
          <p className="text-sm text-muted">
            Navnet og e-posten din fjernes, og du tas ut av alle bedrifter. Timer, oppgaver og avvik du har ført, blir stående hos bedriften uten
            navnet ditt. Er du eneste administrator, må du først gi en annen administrator-rollen.
          </p>
        </div>
        <Field label="Passordet ditt" type="password" autoComplete="current-password" value={passord} onChange={(e) => setPassord(e.target.value)} required />
        <ErrorText>{slett.error?.message}</ErrorText>
        <div className="flex flex-wrap gap-2">
          <SecondaryButton type="submit" className="h-14 border-crit text-crit" disabled={!passord || slett.isPending}>
            {slett.isPending ? "Sletter …" : "Slett kontoen"}
          </SecondaryButton>
          <TextButton onClick={() => { setApen(false); setPassord(""); }}>Avbryt</TextButton>
        </div>
      </form>
    </Card>
  );
}
