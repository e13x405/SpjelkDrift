// Min konto: profil, sikkerhet (passord og tofaktor), oppgaver i kalenderen og sletting av kontoen.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useApper } from "../lib/apper";
import { api, orgStore } from "../lib/api";
import { kollegerQuery, lagreTelefon } from "../lib/brukere";
import { krev } from "../lib/drift";
import { rolleTekst } from "../lib/kjerne";
import { appRoute } from "../router";
import { useNavigate } from "@tanstack/react-router";
import { Card, ErrorText, Field, PageHeader, PrimaryButton, SecondaryButton, TextButton } from "../ui";
import { bekreft } from "../lib/bekreft";
import { Ikon } from "../ikoner";
import { ProfilbildeRediger } from "../Profilbilde";
import { Deler, useDel, type Del } from "./Deler";
import { kopier } from "../lib/kopier";
import { GoogleKobling } from "./GoogleKobling";
import { Passnokler } from "./Passnokler";
import { HurtiglenkerRediger } from "./oversikt/Hurtiglenker";
import { datoOgKlokke } from "../lib/tekst";

const MIN = 8;

const deler: Del[] = [
  { id: "profil", navn: "Profil", hjelp: "Bildet ditt og hvor du er med" },
  { id: "sikkerhet", navn: "Sikkerhet", hjelp: "Passnøkkel, passord og tofaktor" },
  { id: "kalender", navn: "Kalender", hjelp: "Oppgavene dine i kalenderen" },
  { id: "hurtiglenker", navn: "Hurtiglenker", hjelp: "Snarveier på Hjem" },
  { id: "konto", navn: "Konto", hjelp: "Slett kontoen din" },
];

export function Konto() {
  const { me, orgId } = appRoute.useRouteContext();
  const bedrift = me.organizations.find((o) => o.organization_id === orgId);
  const visKalender = me.organizations.some((o) => o.role !== "kunde");
  // Kalenderen viser oppgaver, og de hører til Bygg.
  const { bygg } = useApper();
  const synlige = deler.filter((d) => (d.id !== "kalender" || (visKalender && bygg)) && (d.id !== "hurtiglenker" || visKalender));
  const [valgt, velg] = useDel(synlige);
  const navigate = useNavigate();
  const qc = useQueryClient();
  async function loggUt() {
    await api.POST("/api/auth/logout");
    orgStore.clear();
    qc.clear();
    navigate({ to: "/logg-inn" });
  }
  const hvem = (
    <>
      <div className="truncate text-xl font-semibold">{me.user.name}</div>
      <div className="truncate text-muted">{me.user.email}</div>
    </>
  );
  return (
    <div className="space-y-6">
      <PageHeader title="Min konto">
        {/* På større skjermer står «Logg ut» fast i raden til venstre. */}
        <SecondaryButton className="md:hidden" onClick={loggUt}>
          <Ikon navn="loggut" />
          Logg ut
        </SecondaryButton>
      </PageHeader>
      <Deler deler={synlige} valgt={valgt} onVelg={velg}>
        {valgt === "profil" && (
          <section className="rounded-card bg-surface p-6">
            {orgId ? (
              <ProfilbildeRediger brukerId={me.user.id} navn={me.user.name}>
                {hvem}
              </ProfilbildeRediger>
            ) : (
              hvem
            )}
            {bedrift && bedrift.role !== "kunde" && <MinTelefon id={me.user.id} bedrift={bedrift.organization_name} />}
            <h2 className="mt-6 mb-2 text-sm text-muted">Du er med i</h2>
            <ul className="divide-y divide-line">
              {me.organizations.map((o) => (
                <li key={o.organization_id} className="flex min-h-12 items-center justify-between gap-3 py-2">
                  <span className="min-w-0 truncate font-medium">{o.organization_name}</span>
                  <span className="shrink-0 text-muted">{rolleTekst[o.role] ?? o.role}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {valgt === "sikkerhet" && (
          <>
            <Passnokler />
            <GoogleKobling />
            <Tofaktor />
            <ByttPassord />
          </>
        )}
        {valgt === "kalender" && <Kalender />}
        {valgt === "hurtiglenker" && <HurtiglenkerRediger />}
        {valgt === "konto" && <SlettKonto />}
      </Deler>
    </div>
  );
}

/** Nummeret kollegene ser. Det gjelder bare bedriften man er inne i. */
function MinTelefon({ id, bedrift }: { id: string; bedrift: string }) {
  const qc = useQueryClient();
  const kolleger = useQuery(kollegerQuery);
  const lagret = kolleger.data?.find((k) => k.id === id)?.phone ?? "";
  const [skrevet, setSkrevet] = useState<string | null>(null);
  const verdi = skrevet ?? lagret;
  const lagre = useMutation({
    meta: { melding: "Nummeret er lagret" },
    mutationFn: () => lagreTelefon(id, verdi),
    onSuccess: async () => {
      void qc.invalidateQueries({ queryKey: ["medlemmer"] });
      await qc.invalidateQueries({ queryKey: ["kolleger"] });
      setSkrevet(null);
    },
  });
  // SpjelkDrift-support får ikke se numre.
  if (!kolleger.isSuccess) return null;
  return (
    <form
      className="mt-6 space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        lagre.mutate();
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-[1_1_220px] sm:max-w-xs">
          <Field label="Telefon" type="tel" autoComplete="tel" value={verdi} onChange={(e) => (lagre.reset(), setSkrevet(e.target.value))} />
        </div>
        {verdi.trim() !== lagret && (
          <SecondaryButton type="submit" disabled={lagre.isPending}>
            Lagre
          </SecondaryButton>
        )}
      </div>
      <p className="text-sm text-muted">Ansatte i {bedrift} ser nummeret og kan ringe deg. Kunder ser det ikke.</p>
      <ErrorText>{lagre.error?.message}</ErrorText>
    </form>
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
        <div className="max-w-sm">
          <Field label="Passordet du har nå" type="password" autoComplete="current-password" value={naa} onChange={(e) => setNaa(e.target.value)} required />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={`Nytt passord (minst ${MIN} tegn)`} type="password" autoComplete="new-password" value={nytt} onChange={(e) => setNytt(e.target.value)} required />
          <Field label="Nytt passord en gang til" type="password" autoComplete="new-password" value={igjen} onChange={(e) => setIgjen(e.target.value)} required />
        </div>
        <ErrorText>{bytt.error?.message ?? (forKort ? `Passordet må ha minst ${MIN} tegn.` : ulike ? "Passordene er ikke like." : null)}</ErrorText>
        <PrimaryButton type="submit" className="sm:w-auto sm:px-8" disabled={!kan}>
          {bytt.isPending ? "Bytter …" : "Bytt passord"}
        </PrimaryButton>
      </form>
    </Card>
  );
}

const kalenderQuery = { queryKey: ["kalender"], queryFn: () => krev(api.GET("/api/kalender")), retry: false };
const dato = (iso: string) => datoOgKlokke(iso, { dateStyle: "medium" });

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
      <Card>
        <h2 className="text-lg font-semibold">Slett kontoen min</h2>
        <p className="mt-1 mb-3 text-sm text-muted">Navnet og e-posten din fjernes, og du tas ut av alle bedrifter.</p>
        <SecondaryButton className="border-crit text-crit" onClick={() => setApen(true)}>
          Slett kontoen min
        </SecondaryButton>
      </Card>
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

const tofaktorQuery = { queryKey: ["tofaktor"], queryFn: () => krev(api.GET("/api/me/tofaktor")), retry: false };

/** Tofaktor: en kode fra en app på telefonen (Microsoft Authenticator, Google Authenticator, 1Password) i tillegg til passordet. */
function Tofaktor() {
  const qc = useQueryClient();
  const status = useQuery(tofaktorQuery);
  const [fase, setFase] = useState<"ingen" | "oppsett" | "av">("ingen");
  const [kode, setKode] = useState("");
  const [passord, setPassord] = useState("");
  const [visHemmelighet, setVisHemmelighet] = useState(false);
  const start = useMutation({ mutationFn: () => krev(api.POST("/api/me/tofaktor/start")), onSuccess: () => setFase("oppsett") });
  const ferdig = () => {
    setFase("ingen");
    setKode("");
    setPassord("");
    setVisHemmelighet(false);
    start.reset();
    void qc.invalidateQueries({ queryKey: tofaktorQuery.queryKey });
  };
  const slaPa = useMutation({
    meta: { melding: "Tofaktor er på" },
    mutationFn: () => krev(api.POST("/api/me/tofaktor/aktiver", { body: { secret: start.data!.secret, code: kode } })),
    onSuccess: ferdig,
  });
  const slaAv = useMutation({
    meta: { melding: "Tofaktor er av" },
    mutationFn: () => krev(api.POST("/api/me/tofaktor/slett", { body: { password: passord, code: kode } })),
    onSuccess: ferdig,
  });
  const aktiv = status.data?.active;

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold">Tofaktor</h2>
          <p className="mt-1 text-sm text-muted">
            Ved innlogging taster du også en kode fra en app på telefonen. Da hjelper det ikke at noen får tak i passordet ditt.
          </p>
        </div>
        {status.isSuccess && <span className={"text-sm font-medium " + (aktiv ? "text-ok" : "text-muted")}>{aktiv ? "På" : "Av"}</span>}
      </div>
      <ErrorText>{status.error?.message}</ErrorText>

      {status.isSuccess && fase === "ingen" && (
        <div className="mt-4">
          {aktiv ? (
            <SecondaryButton onClick={() => setFase("av")}>Slå av tofaktor</SecondaryButton>
          ) : (
            <PrimaryButton className="sm:w-auto sm:px-8" disabled={start.isPending} onClick={() => start.mutate()}>
              {start.isPending ? "Gjør klar …" : "Slå på tofaktor"}
            </PrimaryButton>
          )}
          <ErrorText>{start.error?.message}</ErrorText>
        </div>
      )}

      {fase === "oppsett" && start.data && (
        <form
          className="mt-5 grid gap-5 sm:grid-cols-[auto_1fr]"
          onSubmit={(e) => {
            e.preventDefault();
            slaPa.mutate();
          }}
        >
          <div
            role="img"
            aria-label="QR-kode til autentiseringsappen"
            className="size-44 shrink-0 overflow-hidden rounded-control border border-line [&>svg]:size-full"
            dangerouslySetInnerHTML={{ __html: start.data.qr_svg }}
          />
          <div className="min-w-0 space-y-3">
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              <li>Åpne autentiseringsappen på telefonen og velg å legge til en konto.</li>
              <li>Skann QR-koden.</li>
              <li>Skriv inn de seks sifrene appen viser.</li>
            </ol>
            <Field label="Kode fra appen" inputMode="numeric" autoComplete="one-time-code" maxLength={7} autoFocus required value={kode} onChange={(e) => setKode(e.target.value)} />
            <ErrorText>{slaPa.error?.message}</ErrorText>
            <div className="flex flex-wrap gap-2">
              <PrimaryButton type="submit" className="sm:w-auto sm:px-8" disabled={kode.replace(/\s/g, "").length !== 6 || slaPa.isPending}>
                {slaPa.isPending ? "Sjekker …" : "Bekreft og slå på"}
              </PrimaryButton>
              <TextButton onClick={ferdig}>Avbryt</TextButton>
            </div>
            <div>
              <TextButton className="!px-0" onClick={() => setVisHemmelighet((v) => !v)}>
                {visHemmelighet ? "Skjul nøkkelen" : "Kan ikke skanne? Vis nøkkelen"}
              </TextButton>
              {visHemmelighet && <div className="rounded-control bg-raised p-3 font-mono text-sm break-all">{start.data.secret}</div>}
            </div>
          </div>
        </form>
      )}

      {fase === "av" && (
        <form
          className="mt-5 max-w-sm space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            slaAv.mutate();
          }}
        >
          <p className="text-sm text-muted">For å slå av må du bekrefte med passordet og en kode fra appen.</p>
          <Field label="Passordet ditt" type="password" autoComplete="current-password" autoFocus required value={passord} onChange={(e) => setPassord(e.target.value)} />
          <Field label="Kode fra appen" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required value={kode} onChange={(e) => setKode(e.target.value)} />
          <ErrorText>{slaAv.error?.message}</ErrorText>
          <div className="flex flex-wrap gap-2">
            <SecondaryButton type="submit" className="border-crit text-crit" disabled={!passord || kode.replace(/\s/g, "").length !== 6 || slaAv.isPending}>
              {slaAv.isPending ? "Slår av …" : "Slå av tofaktor"}
            </SecondaryButton>
            <TextButton onClick={ferdig}>Avbryt</TextButton>
          </div>
        </form>
      )}
    </Card>
  );
}
