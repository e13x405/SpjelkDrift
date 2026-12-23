import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Innloggingsramme } from "../Innloggingsramme";
import { Ikon } from "../ikoner";
import { api } from "../lib/api";
import { enhet, ikkeTilbyIgjen, kanBrukes, leggTilPassnokkel, loggInnMedPassnokkel, metoderQuery, skalTilbys } from "../lib/passnokkel";
import { meQuery } from "../lib/queries";
import { ErrorText, Field, PassordFelt, PrimaryButton, SecondaryButton, TextButton } from "../ui";

const googleFeil: Record<string, string> = {
  ukjent: "Google-kontoen er ikke koblet til en konto her. Logg inn med passord, og koble den til under Min konto, Sikkerhet.",
  feil: "Innloggingen med Google ble ikke fullført. Prøv igjen.",
};

const INGEN_KONTAKT = "Får ikke kontakt med serveren. Sjekk nettet og prøv igjen.";

export function Login() {
  const navigate = useNavigate();
  const router = useRouter();
  const { til, google } = useSearch({ from: "/logg-inn" });
  const queryClient = useQueryClient();
  // Koden er et eget steg, og kommer bare når kontoen har tofaktor.
  const [steg, setSteg] = useState<"passord" | "kode" | "glemt" | "tilbud">(google === "kode" ? "kode" : "passord");
  const [epost, setEpost] = useState("");
  const [passord, setPassord] = useState("");
  const [error, setError] = useState<string | null>((google && googleFeil[google]) || null);
  const [busy, setBusy] = useState(false);
  // Koden hører til innlogging med Google, ikke til e-post og passord.
  const viaGoogle = google === "kode" && !passord;

  function bytt(til: typeof steg) {
    setError(null);
    setSteg(til);
  }

  const metoder = useQuery(metoderQuery).data;
  const passnokkelUrl = metoder?.passkey_url;
  const medPassnokkel = kanBrukes(passnokkelUrl);
  const venter = useRef<AbortController | null>(null);

  // Nettleseren foreslår passnøkkelen i e-postfeltet. Spørsmålet varer i fem minutter hos serveren, så det fornyes før det.
  useEffect(() => {
    if (!medPassnokkel || steg !== "passord" || busy) return;
    let av = false;
    async function lytt() {
      if (!(await PublicKeyCredential.isConditionalMediationAvailable?.()) || av) return;
      while (!av) {
        const forsok = new AbortController();
        venter.current = forsok;
        const klokke = setTimeout(() => forsok.abort(), 4 * 60_000);
        try {
          if (await loggInnMedPassnokkel(forsok.signal, true)) {
            if (!av) await inne(false);
            return;
          }
          // Avbrutt av klokka: spør på nytt. Avbrutt av noe annet: la være.
          if (!forsok.signal.aborted) return;
        } catch (e) {
          // Serveren kjente ikke passnøkkelen. Er det nettet som er borte, sier «Logg inn» fra om det.
          if (!av && !(e instanceof TypeError)) setError(e instanceof Error ? e.message : INGEN_KONTAKT);
          return;
        } finally {
          clearTimeout(klokke);
        }
      }
    }
    void lytt();
    return () => {
      av = true;
      venter.current?.abort();
    };
  }, [medPassnokkel, steg, busy]);

  async function brukPassnokkel() {
    // Bare ett spørsmål om gangen til nettleseren.
    venter.current?.abort();
    setBusy(true);
    setError(null);
    try {
      if (await loggInnMedPassnokkel(new AbortController().signal)) await inne(false);
    } catch (e) {
      setError(e instanceof TypeError ? INGEN_KONTAKT : e instanceof Error ? e.message : INGEN_KONTAKT);
    } finally {
      setBusy(false);
    }
  }

  function videre() {
    if (til) router.history.push(til);
    else navigate({ to: "/" });
  }

  /** Serveren har sluppet oss inn. Hent brukeren og gå videre. */
  async function inne(tilby: boolean) {
    await queryClient.invalidateQueries({ queryKey: ["me"] });
    // Hvis nettleseren ikke lagret innloggingen (f.eks. Secure-cookie over http), si fra i stedet for å stå stille.
    const me = await queryClient.fetchQuery(meQuery);
    if (!me) {
      return setError(
        "Innloggingen ble ikke lagret i nettleseren. Over vanlig http må serveren ha COOKIE_SECURE=false.",
      );
    }
    if (tilby && !me.must_change_password && (await skalTilbys(passnokkelUrl))) bytt("tilbud");
    else videre();
  }

  async function loggInn(totp: string | null) {
    setBusy(true);
    setError(null);
    try {
      const { error } =
        viaGoogle && totp
          ? await api.POST("/api/auth/google/kode", { body: { totp } })
          : await api.POST("/api/auth/login", { body: { email: epost, password: passord, client: "web", totp } });
      if (!error) await inne(true);
      else if (error.code === "totp_required") bytt("kode");
      else if (error.code === "too_many_requests")
        setError(
          totp
            ? "For mange feil koder. Vent et kvarter og prøv igjen."
            : "For mange forsøk med feil passord. Vent et kvarter og prøv igjen, eller be lederen din om en lenke til nytt passord.",
        );
      else if (error.code === "bad_credentials") setError("E-posten eller passordet stemmer ikke.");
      else setError(error.message);
    } catch {
      setError(INGEN_KONTAKT);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Innloggingsramme>
      {steg === "passord" && (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            void loggInn(null);
          }}
        >
          <Tittel>{til ? "Logg inn for å fortsette" : "Logg inn"}</Tittel>
          <Field label="E-post eller brukernavn" name="email" type="text" inputMode="email" autoCapitalize="none" autoComplete={medPassnokkel ? "username webauthn" : "username"} autoFocus required value={epost} onChange={(e) => setEpost(e.target.value)} />
          <div className="relative">
            <PassordFelt label="Passord" name="password" autoComplete="current-password" required value={passord} onChange={(e) => setPassord(e.target.value)} />
            <button type="button" onClick={() => bytt("glemt")} className="absolute -top-2.5 right-0 h-10 text-sm font-medium text-link hover:underline">
              Glemt passord?
            </button>
          </div>
          <ErrorText>{error}</ErrorText>
          <div className="space-y-3">
            <PrimaryButton type="submit" disabled={busy}>
              {busy ? "Logger inn …" : "Logg inn"}
            </PrimaryButton>
            {medPassnokkel && (
              <SecondaryButton className="h-14 w-full" disabled={busy} onClick={brukPassnokkel}>
                <Ikon navn="passnokkel" />
                Logg inn med passnøkkel
              </SecondaryButton>
            )}
            {metoder?.google && passnokkelUrl === window.location.origin && (
              <a
                href={"/api/auth/google/start" + (til ? `?til=${encodeURIComponent(til)}` : "")}
                className="inline-flex h-14 w-full items-center justify-center gap-2 rounded-control border border-line bg-bg px-5 font-medium text-text hover:bg-raised"
              >
                <img src="/google.svg" alt="" className="size-5" />
                Logg inn med Google
              </a>
            )}
          </div>
          <p className="text-sm text-muted">Har du ikke konto? Lederen din lager den for deg.</p>
        </form>
      )}
      {steg === "kode" && <Kode busy={busy} error={error} onKode={loggInn} onTilbake={() => bytt("passord")} />}
      {steg === "tilbud" && <Tilbud onFerdig={videre} />}
      {steg === "glemt" && <GlemtPassord epost={epost} onTilbake={() => bytt("passord")} />}
    </Innloggingsramme>
  );
}

function Tittel({ children }: { children: ReactNode }) {
  return <h1 className="text-3xl font-semibold tracking-tight">{children}</h1>;
}

/** Steg to for kontoer med tofaktor. Sendes av seg selv når alle seks sifrene er på plass. */
function Kode({ busy, error, onKode, onTilbake }: { busy: boolean; error: string | null; onKode: (kode: string) => Promise<void>; onTilbake: () => void }) {
  const [kode, setKode] = useState("");
  const felt = useRef<HTMLDivElement>(null);
  const sifre = kode.replace(/\D/g, "");

  async function send(k: string) {
    if (busy || k.length !== 6) return;
    await onKode(k);
    // Er vi fortsatt her, var koden feil: klar for neste.
    setKode("");
    felt.current?.querySelector("input")?.focus();
  }

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void send(sifre);
      }}
    >
      <div className="space-y-2">
        <Tittel>Skriv inn koden</Tittel>
        <p className="text-muted">Åpne autentiseringsappen på telefonen. Koden har seks sifre.</p>
      </div>
      <div ref={felt}>
        <Field
          label="Kode"
          name="totp"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          autoFocus
          required
          value={kode}
          onChange={(e) => {
            setKode(e.target.value);
            const nye = e.target.value.replace(/\D/g, "");
            if (nye.length === 6 && nye !== sifre) void send(nye);
          }}
        />
      </div>
      <ErrorText>{error}</ErrorText>
      <PrimaryButton type="submit" disabled={busy || sifre.length !== 6}>
        {busy ? "Logger inn …" : "Logg inn"}
      </PrimaryButton>
      <TextButton className="-ml-3" onClick={onTilbake}>
        Tilbake
      </TextButton>
    </form>
  );
}

/** Vises én gang etter innlogging med passord, på enheter som har Face ID eller lignende. */
function Tilbud({ onFerdig }: { onFerdig: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { metode } = enhet();
  async function leggTil() {
    setBusy(true);
    setError(null);
    try {
      if (await leggTilPassnokkel()) return onFerdig();
    } catch (e) {
      setError(e instanceof Error ? e.message : INGEN_KONTAKT);
    }
    setBusy(false);
  }
  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <Tittel>Logg inn uten passord neste gang</Tittel>
        <p className="text-muted">Bruk {metode}. Passordet virker fortsatt.</p>
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="space-y-3">
        <PrimaryButton onClick={leggTil} disabled={busy}>
          {busy ? "Venter på enheten …" : "Legg til passnøkkel"}
        </PrimaryButton>
        <SecondaryButton
          className="h-14 w-full"
          disabled={busy}
          onClick={() => {
            ikkeTilbyIgjen();
            onFerdig();
          }}
        >
          Ikke nå
        </SecondaryButton>
      </div>
      <p className="text-sm text-muted">Du finner den igjen under Min konto, Sikkerhet.</p>
    </div>
  );
}

// Sender en lenke for nytt passord på e-post. Svaret sier ikke om kontoen finnes.
function GlemtPassord({ epost: skrevet, onTilbake }: { epost: string; onTilbake: () => void }) {
  const [epost, setEpost] = useState(skrevet);
  const [sendt, setSendt] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setFeil(null);
    try {
      const { data, error } = await api.POST("/api/auth/glemt-passord", { body: { email: epost.trim() } });
      if (error) setFeil(error.code === "too_many_requests" ? "For mange forsøk. Vent litt og prøv igjen." : error.message);
      else if (data && !data.email_enabled) setFeil("E-post er ikke satt opp ennå. Be driftslederen din om en lenke for nytt passord.");
      else setSendt(true);
    } catch {
      setFeil(INGEN_KONTAKT);
    }
    setBusy(false);
  }
  const tilbake = (
    <TextButton className="-ml-3" onClick={onTilbake}>
      Tilbake til innlogging
    </TextButton>
  );
  if (sendt)
    return (
      <div className="space-y-5">
        <Tittel>Sjekk e-posten</Tittel>
        <p className="text-muted">Finnes det en konto for {epost.trim()}, ligger det snart en lenke for nytt passord der. Den virker i én time.</p>
        {tilbake}
      </div>
    );
  return (
    <form onSubmit={send} className="space-y-5">
      <div className="space-y-2">
        <Tittel>Nytt passord</Tittel>
        <p className="text-muted">Vi sender deg en lenke på e-post.</p>
      </div>
      <Field label="E-post" type="text" inputMode="email" autoCapitalize="none" autoComplete="username" value={epost} onChange={(e) => setEpost(e.target.value)} required autoFocus />
      <ErrorText>{feil}</ErrorText>
      <PrimaryButton type="submit" disabled={busy || !epost.trim()}>
        {busy ? "Sender …" : "Send lenke"}
      </PrimaryButton>
      {tilbake}
    </form>
  );
}
