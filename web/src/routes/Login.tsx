import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { meQuery } from "../lib/queries";
import { SkjaerScene } from "../Skjaer";
import { ErrorText, Field, PrimaryButton, SecondaryButton } from "../ui";

export function Login() {
  const navigate = useNavigate();
  const router = useRouter();
  const { til } = useSearch({ from: "/logg-inn" });
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Vises når kontoen har tofaktor og serveren ber om koden.
  const [needsCode, setNeedsCode] = useState(false);
  const [glemt, setGlemt] = useState(false);
  const [visPassord, setVisPassord] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    const totp = form.get("totp");
    let error;
    try {
      ({ error } = await api.POST("/api/auth/login", {
        body: {
          email: String(form.get("email")),
          password: String(form.get("password")),
          client: "web",
          totp: totp ? String(totp) : null,
        },
      }));
    } catch {
      setBusy(false);
      return setError("Får ikke kontakt med serveren. Sjekk at den kjører, og prøv igjen.");
    }
    setBusy(false);
    if (error?.code === "totp_required") {
      setNeedsCode(true);
      return;
    }
    if (error?.code === "too_many_requests")
      return setError("For mange forsøk med feil passord. Vent et kvarter og prøv igjen, eller be lederen din om en lenke til nytt passord.");
    if (error?.code === "bad_credentials")
      return setError("E-posten eller passordet stemmer ikke. Sjekk og prøv igjen, eller trykk «Glemt passord?» under.");
    if (error) return setError(error.message);
    await queryClient.invalidateQueries({ queryKey: ["me"] });
    // Hvis nettleseren ikke lagret innloggingen (f.eks. Secure-cookie over http), si fra i stedet for å stå stille.
    const me = await queryClient.fetchQuery(meQuery);
    if (!me) {
      return setError(
        "Innloggingen ble ikke lagret i nettleseren. Over vanlig http må serveren ha COOKIE_SECURE=false.",
      );
    }
    if (til) router.history.push(til);
    else navigate({ to: "/" });
  }

  return (
    <main className="flex min-h-full flex-col">
      <SkjaerScene className="h-36 shrink-0 sm:h-52" />
      <div className="mx-auto w-full max-w-sm space-y-3 px-6 py-8 sm:px-0 sm:py-12">
      <form onSubmit={onSubmit} className="w-full max-w-sm space-y-4">
        <h1 className="mb-6">
          <img src="/ordmerke-lys.svg" alt="SpjelkDrift" className="h-10 dark:hidden" />
          <img src="/ordmerke-mork.svg" alt="SpjelkDrift" className="hidden h-10 dark:block" />
        </h1>
        <div>
          <p className="text-2xl font-semibold tracking-tight">{til ? "Logg inn for å fortsette" : "Velkommen tilbake"}</p>
          <p className="mt-1 text-muted">Bruk e-posten og passordet du fikk av lederen din.</p>
        </div>
        <Field label="E-post eller brukernavn" name="email" type="text" inputMode="email" autoCapitalize="none" autoComplete="username" autoFocus required />
        <div className="relative">
          <Field label="Passord" name="password" type={visPassord ? "text" : "password"} autoComplete="current-password" required />
          <button
            type="button"
            onClick={() => setVisPassord(!visPassord)}
            aria-pressed={visPassord}
            className="absolute right-1 bottom-0 h-12 rounded-control px-3 text-sm font-semibold text-link hover:bg-raised"
          >
            {visPassord ? "Skjul" : "Vis"}
          </button>
        </div>
        {needsCode && (
          <Field
            label="Kode fra autentiseringsappen"
            name="totp"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]{6,7}"
            autoFocus
            required
          />
        )}
        {needsCode && <p className="-mt-2 text-sm text-muted">Kontoen din er beskyttet med to trinn. Åpne autentiseringsappen på telefonen og skriv inn tallene som vises.</p>}
        <ErrorText>{error}</ErrorText>
        <PrimaryButton type="submit" disabled={busy}>
          {busy ? "Logger inn …" : "Logg inn"}
        </PrimaryButton>
      </form>
      <button type="button" className="min-h-12 text-sm font-semibold text-link underline-offset-2 hover:underline" onClick={() => setGlemt(!glemt)}>
        Glemt passord?
      </button>
      {glemt && <GlemtPassord />}
      </div>
    </main>
  );
}

// Sender en lenke for nytt passord på e-post. Svaret sier ikke om kontoen finnes.
function GlemtPassord() {
  const [epost, setEpost] = useState("");
  const [svar, setSvar] = useState<string | null>(null);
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
      else setSvar("Finnes kontoen, får du en e-post med en lenke for nytt passord. Lenken varer i én time.");
    } catch {
      setFeil("Får ikke kontakt med serveren. Prøv igjen.");
    }
    setBusy(false);
  }
  if (svar) return <p className="rounded-card bg-surface p-4">{svar}</p>;
  return (
    <form onSubmit={send} className="space-y-3 rounded-card bg-surface p-4">
      <Field label="E-post for kontoen" type="text" inputMode="email" autoCapitalize="none" autoComplete="username" value={epost} onChange={(e) => setEpost(e.target.value)} required autoFocus />
      <ErrorText>{feil}</ErrorText>
      <SecondaryButton type="submit" disabled={busy || !epost.trim()}>
        {busy ? "Sender …" : "Send lenke"}
      </SecondaryButton>
    </form>
  );
}
