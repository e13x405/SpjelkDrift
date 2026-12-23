// Offentlig: lenke for nytt passord fra driftslederen. Personen velger nytt passord og er inne.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { api, orgStore } from "../lib/api";
import { krev } from "../lib/drift";
import { Innloggingsramme } from "../Innloggingsramme";
import { meQuery } from "../lib/queries";
import { nyttPassordRoute } from "../router";
import { ErrorText, Field, PrimaryButton } from "../ui";

const MIN = 8;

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
    <Innloggingsramme>
      {info.isPending && <p className="text-muted">Henter …</p>}
      {info.isError && (
        <div className="space-y-2 rounded-card bg-surface p-5">
          <h1 className="text-3xl font-semibold tracking-tight">Lenken virker ikke</h1>
          <p className="text-muted">Den kan være brukt eller utløpt. Be driftslederen din om en ny.</p>
        </div>
      )}

      {d && (
        <form onSubmit={onSubmit} className="space-y-4">
          <header className="space-y-1">
            <h1 className="text-3xl font-semibold tracking-tight break-words">Nytt passord</h1>
            <p className="text-muted">
              For {d.name} i {d.organization_name}.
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
    </Innloggingsramme>
  );
}
