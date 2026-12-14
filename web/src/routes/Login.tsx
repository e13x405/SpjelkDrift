import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { meQuery } from "../lib/queries";
import { ErrorText, Field, PrimaryButton } from "../ui";

export function Login() {
  const navigate = useNavigate();
  const router = useRouter();
  const { til } = useSearch({ from: "/logg-inn" });
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Vises når kontoen har tofaktor og serveren ber om koden.
  const [needsCode, setNeedsCode] = useState(false);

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
    <main className="grid min-h-full place-items-center p-6">
      <form onSubmit={onSubmit} className="w-full max-w-sm space-y-4">
        <h1 className="mb-2">
          <img src="/ordmerke-lys.svg" alt="SpjelkDrift" className="h-10 dark:hidden" />
          <img src="/ordmerke-mork.svg" alt="SpjelkDrift" className="hidden h-10 dark:block" />
        </h1>
        <Field label="E-post" name="email" type="text" inputMode="email" autoCapitalize="none" autoComplete="username" required />
        <Field label="Passord" name="password" type="password" autoComplete="current-password" required />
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
        <ErrorText>{error}</ErrorText>
        <PrimaryButton type="submit" disabled={busy}>
          Logg inn
        </PrimaryButton>
      </form>
      <p className="text-sm text-muted">Glemt passordet? Be driftslederen din om en lenke for nytt passord.</p>
    </main>
  );
}
