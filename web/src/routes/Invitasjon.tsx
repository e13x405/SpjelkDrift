// Offentlig: den inviterte åpner lenken fra driftslederen, velger navn og passord (eller logger inn med
// kontoen sin) og er inne. Åpnes ofte på mobil.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { api, orgStore } from "../lib/api";
import { krev } from "../lib/drift";
import { meQuery } from "../lib/queries";
import { invitasjonRoute } from "../router";
import { ErrorText, Field, PrimaryButton } from "../ui";

const MIN = 8;

const rolleTekst: Record<string, string> = {
  administrator: "administrator",
  driftsleder: "driftsleder",
  feltarbeider: "feltarbeider",
  forvalter: "forvalter",
  brannvernleder: "brannansvarlig",
  leverandor: "leverandør",
  leser: "leser",
  kunde: "kunde",
};

export function Invitasjon() {
  const { token } = invitasjonRoute.useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const info = useQuery({
    queryKey: ["invitasjon", token],
    queryFn: () => krev(api.GET("/api/invitasjon/{token}", { params: { path: { token } } })),
    retry: false,
  });
  const [navn, setNavn] = useState<string | null>(null);
  const [passord, setPassord] = useState("");
  const [igjen, setIgjen] = useState("");

  const godta = useMutation({
    mutationFn: () =>
      krev(
        api.POST("/api/invitasjon/{token}", {
          params: { path: { token } },
          body: { name: navn ?? info.data?.name ?? null, password: passord, client: "web" },
        }),
      ),
    onSuccess: async () => {
      orgStore.clear();
      await queryClient.invalidateQueries({ queryKey: ["me"] });
      await queryClient.fetchQuery(meQuery);
      // Appen sender kunder videre til kundesiden.
      navigate({ to: "/" });
    },
  });

  const d = info.data;
  const finnes = d?.user_exists ?? false;
  const ulike = !finnes && igjen.length > 0 && igjen !== passord;
  const kanSende = finnes
    ? passord.length > 0
    : passord.length >= MIN && igjen === passord && (navn ?? d?.name ?? "").trim().length > 0;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (kanSende) godta.mutate();
  }

  return (
    <main className="mx-auto flex min-h-full max-w-sm flex-col gap-5 px-4 py-8 sm:py-12">
      <img src="/ordmerke-lys.svg" alt="SpjelkDrift" className="h-9 self-start dark:hidden" />
      <img src="/ordmerke-mork.svg" alt="SpjelkDrift" className="hidden h-9 self-start dark:block" />

      {info.isPending && <p className="text-muted">Henter …</p>}
      {info.isError && (
        <div className="space-y-2 rounded-card border border-line bg-surface p-5">
          <h1 className="text-2xl font-extrabold">Lenken virker ikke</h1>
          <p className="text-muted">Den kan være brukt, utløpt eller trukket tilbake. Be om en ny invitasjon.</p>
        </div>
      )}

      {d && (
        <form onSubmit={onSubmit} className="space-y-4">
          <header className="space-y-1">
            <h1 className="text-2xl font-extrabold break-words">Bli med i {d.organization_name}</h1>
            <p className="text-muted">
              Du er invitert som {rolleTekst[d.role] ?? d.role}
              {d.customer_name ? ` for ${d.customer_name}` : ""}.
            </p>
          </header>
          <Field label="E-post" value={d.email} readOnly autoComplete="username" />
          {finnes ? (
            <>
              <p className="text-sm text-muted">Du har allerede en konto. Logg inn med passordet ditt.</p>
              <Field
                label="Passord"
                type="password"
                value={passord}
                onChange={(e) => setPassord(e.target.value)}
                autoComplete="current-password"
                required
                autoFocus
              />
            </>
          ) : (
            <>
              <Field
                label="Navn"
                value={navn ?? d.name ?? ""}
                onChange={(e) => setNavn(e.target.value)}
                autoComplete="name"
                maxLength={120}
                required
              />
              <Field
                label={`Velg passord (minst ${MIN} tegn)`}
                type="password"
                value={passord}
                onChange={(e) => setPassord(e.target.value)}
                autoComplete="new-password"
                minLength={MIN}
                required
              />
              <Field
                label="Passordet en gang til"
                type="password"
                value={igjen}
                onChange={(e) => setIgjen(e.target.value)}
                autoComplete="new-password"
                required
              />
              {ulike && <ErrorText>Passordene er ikke like.</ErrorText>}
            </>
          )}
          <ErrorText>{godta.error?.message}</ErrorText>
          <PrimaryButton type="submit" disabled={!kanSende || godta.isPending}>
            {godta.isPending ? "Et øyeblikk …" : finnes ? "Logg inn og bli med" : "Lag konto"}
          </PrimaryButton>
        </form>
      )}
    </main>
  );
}
