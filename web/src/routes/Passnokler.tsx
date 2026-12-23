// Passnøklene mine, under Min konto > Sikkerhet.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { bekreft } from "../lib/bekreft";
import { api } from "../lib/api";
import { krev } from "../lib/drift";
import { enhet, kanBrukes, leggTilPassnokkel, metoderQuery, passnoklerQuery, TrengerPassord } from "../lib/passnokkel";
import { Card, ErrorText, PassordFelt, PrimaryButton, SecondaryButton, TextButton } from "../ui";

const dato = (iso: string) => new Date(iso).toLocaleDateString("nb-NO", { day: "numeric", month: "long", year: "numeric" });

export function Passnokler() {
  const qc = useQueryClient();
  const url = useQuery(metoderQuery).data?.passkey_url;
  const nokler = useQuery({ ...passnoklerQuery, enabled: !!url });
  const [passord, setPassord] = useState<string | null>(null);
  const leggTil = useMutation({
    mutationFn: () => leggTilPassnokkel(passord || undefined),
    onSuccess: (laget) => {
      setPassord(null);
      if (laget) void qc.invalidateQueries({ queryKey: passnoklerQuery.queryKey });
    },
    onError: (e) => {
      if (e instanceof TrengerPassord) setPassord("");
    },
  });
  const fjern = useMutation({
    meta: { melding: "Passnøkkelen er fjernet" },
    mutationFn: (id: string) => krev(api.DELETE("/api/me/passnokler/{id}", { params: { path: { id } } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: passnoklerQuery.queryKey }),
  });
  if (!url) return null;
  const kan = kanBrukes(url);
  const { metode } = enhet();

  return (
    <Card>
      <h2 className="text-lg font-semibold">Passnøkkel</h2>
      <p className="mt-1 text-sm text-muted">
        Logg inn med {metode} i stedet for passord og kode. Passordet virker fortsatt.
      </p>
      <ErrorText>{nokler.error?.message ?? fjern.error?.message}</ErrorText>
      {!!nokler.data?.length && (
        <ul className="mt-3 divide-y divide-line">
          {nokler.data.map((n) => (
            <li key={n.id} className="flex min-h-14 items-center justify-between gap-3 py-1">
              <div className="min-w-0">
                <div className="truncate font-medium">{n.name}</div>
                <div className="text-sm text-muted">{n.last_used_at ? `Sist brukt ${dato(n.last_used_at)}` : `Lagt til ${dato(n.created_at)}`}</div>
              </div>
              <TextButton
                aria-label={`Fjern passnøkkelen ${n.name}`}
                disabled={fjern.isPending}
                onClick={async () => {
                  if (await bekreft({ tekst: `Fjerne passnøkkelen «${n.name}»?`, detalj: "Den kan ikke brukes til å logge inn mer. Du kan også slette den fra passordene på enheten.", ja: "Fjern" })) fjern.mutate(n.id);
                }}
              >
                Fjern
              </TextButton>
            </li>
          ))}
        </ul>
      )}
      {kan ? (
        <form
          className="mt-4 max-w-sm space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            leggTil.mutate();
          }}
        >
          {passord !== null && (
            <PassordFelt label="Bekreft med passordet ditt" autoComplete="current-password" autoFocus required value={passord} onChange={(e) => setPassord(e.target.value)} />
          )}
          <ErrorText>{leggTil.error instanceof TrengerPassord ? null : leggTil.error?.message}</ErrorText>
          {nokler.data?.length ? (
            <SecondaryButton type="submit" disabled={leggTil.isPending || passord === ""}>
              Legg til en til
            </SecondaryButton>
          ) : (
            <PrimaryButton type="submit" className="sm:w-auto sm:px-8" disabled={leggTil.isPending || nokler.isPending || passord === ""}>
              {leggTil.isPending ? "Venter på enheten …" : passord === null ? "Legg til passnøkkel" : "Fortsett"}
            </PrimaryButton>
          )}
        </form>
      ) : window.location.origin === url ? (
        <p className="mt-3 text-sm">Denne nettleseren støtter ikke passnøkler.</p>
      ) : (
        <p className="mt-3 text-sm">
          Passnøkler virker bare på{" "}
          <a className="text-link underline-offset-2 hover:underline" href={`${url}/innstillinger/konto#sikkerhet`}>
            {url.replace("https://", "")}
          </a>
          .
        </p>
      )}
    </Card>
  );
}
