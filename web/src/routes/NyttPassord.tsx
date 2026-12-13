// Offentlig: lenke for nytt passord fra driftslederen. Personen velger nytt passord og er inne.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { api, orgStore } from "../lib/api";
import { krev } from "../lib/drift";
import { meQuery } from "../lib/queries";
import { nyttPassordRoute } from "../router";
import { ErrorText, Field, PrimaryButton } from "../ui";

const MIN = 10;

export function NyttPassord() {
  const { token } = nyttPassordRoute.useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const info = useQuery({
    queryKey: ["nytt-passord", token],
    queryFn: () => krev(api.GET("/api/nytt-passord/{token}", { params: { path: { token } } })),
    retry: false,
  });
  const [passord, setPassord] = useState("");
  const [igjen, setIgjen] = useState("");

  const sett = useMutation({
    mutationFn: () => krev(api.POST("/api/nytt-passord/{token}", { params: { path: { token } }, body: { password: passord, client: "web" } })),
    onSuccess: async () => {
      orgStore.clear();
      await queryClient.invalidateQueries({ queryKey: ["me"] });
      await queryClient.fetchQuery(meQuery);
      navigate({ to: "/" });
    },
  });

  const ulike = igjen.length > 0 && igjen !== passord;
  const kan = passord.length >= MIN && passord === igjen && !sett.isPending;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (kan) sett.mutate();
  }

  const d = info.data;
  return (
    <main className="mx-auto flex min-h-full max-w-sm flex-col gap-5 px-4 py-8 sm:py-12">
      <img src="/ordmerke-lys.svg" alt="SpjelkDrift" className="h-9 self-start dark:hidden" />
      <img src="/ordmerke-mork.svg" alt="SpjelkDrift" className="hidden h-9 self-start dark:block" />

      {info.isPending && <p className="text-muted">Henter …</p>}
      {info.isError && (
        <div className="space-y-2 rounded-card border border-line bg-surface p-5">
          <h1 className="text-2xl font-extrabold">Lenken virker ikke</h1>
          <p className="text-muted">Den kan være brukt eller utløpt. Be driftslederen din om en ny.</p>
        </div>
      )}

      {d && (
        <form onSubmit={onSubmit} className="space-y-4">
          <header className="space-y-1">
            <h1 className="text-2xl font-extrabold break-words">Nytt passord</h1>
            <p className="text-muted">
              Hei, {d.name}! Velg et nytt passord for kontoen din i {d.organization_name}.
            </p>
          </header>
          <Field label="E-post" value={d.email} readOnly autoComplete="username" />
          <Field
            label={`Nytt passord (minst ${MIN} tegn)`}
            type="password"
            value={passord}
            onChange={(e) => setPassord(e.target.value)}
            autoComplete="new-password"
            minLength={MIN}
            required
            autoFocus
          />
          <Field label="Nytt passord en gang til" type="password" value={igjen} onChange={(e) => setIgjen(e.target.value)} autoComplete="new-password" required />
          <ErrorText>{sett.error?.message ?? (ulike ? "Passordene er ikke like." : null)}</ErrorText>
          <PrimaryButton type="submit" disabled={!kan}>
            {sett.isPending ? "Et øyeblikk …" : "Lagre og logg inn"}
          </PrimaryButton>
        </form>
      )}
    </main>
  );
}
