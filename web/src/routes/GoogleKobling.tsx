// Google-kontoen min, under Min konto > Sikkerhet. Vises bare når Google er satt opp på serveren.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../lib/api";
import { bekreft } from "../lib/bekreft";
import { krev } from "../lib/drift";
import { metoderQuery, TrengerPassord } from "../lib/passnokkel";
import { kontoRoute } from "../router";
import { Card, ErrorText, PassordFelt, SecondaryButton } from "../ui";

const googleQuery = { queryKey: ["google"], queryFn: () => krev(api.GET("/api/me/google")) };

const feilTekst: Record<string, string> = {
  opptatt: "Google-kontoen er allerede koblet til en annen bruker her.",
  feil: "Koblingen til Google ble ikke fullført. Prøv igjen.",
};

export function GoogleKobling() {
  const qc = useQueryClient();
  const { google: svar } = kontoRoute.useSearch();
  const metoder = useQuery(metoderQuery).data;
  const status = useQuery({ ...googleQuery, enabled: !!metoder?.google });
  const [passord, setPassord] = useState<string | null>(null);
  const koble = useMutation({
    mutationFn: async () => {
      const r = await api.POST("/api/me/google/start", { body: { password: passord || undefined } });
      if (r.error?.code === "password_required") throw new TrengerPassord();
      const { url } = await krev(Promise.resolve(r));
      window.location.assign(url);
    },
    onError: (e) => {
      if (e instanceof TrengerPassord) setPassord("");
    },
  });
  const fjern = useMutation({
    meta: { melding: "Google er koblet fra" },
    mutationFn: () => krev(api.DELETE("/api/me/google")),
    onSuccess: () => qc.invalidateQueries({ queryKey: googleQuery.queryKey }),
  });
  if (!metoder?.google) return null;
  const epost = status.data?.email;
  const riktigAdresse = metoder.passkey_url === window.location.origin;

  return (
    <Card>
      <h2 className="text-lg font-semibold">Google</h2>
      <p className="mt-1 text-sm text-muted">
        {epost ? `Du kan logge inn med ${epost}.` : "Koble til Google-kontoen din, så kan du logge inn med den."} Tofaktor gjelder fortsatt.
      </p>
      <div className="mt-4 max-w-sm space-y-4">
        <ErrorText>{status.error?.message ?? fjern.error?.message ?? (!epost && svar ? feilTekst[svar] : null)}</ErrorText>
        {epost ? (
          <SecondaryButton
            disabled={fjern.isPending}
            onClick={async () => {
              if (await bekreft({ tekst: "Koble fra Google?", detalj: "Du logger inn med passord eller passnøkkel i stedet.", ja: "Koble fra" })) fjern.mutate();
            }}
          >
            Koble fra
          </SecondaryButton>
        ) : riktigAdresse ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              koble.mutate();
            }}
          >
            {passord !== null && (
              <PassordFelt label="Bekreft med passordet ditt" autoComplete="current-password" autoFocus required value={passord} onChange={(e) => setPassord(e.target.value)} />
            )}
            <ErrorText>{koble.error instanceof TrengerPassord ? null : koble.error?.message}</ErrorText>
            <SecondaryButton type="submit" disabled={koble.isPending || status.isPending || passord === ""}>
              {passord === null ? "Koble til Google" : "Fortsett til Google"}
            </SecondaryButton>
          </form>
        ) : (
          <p className="text-sm">
            Google virker bare på{" "}
            <a className="text-link underline-offset-2 hover:underline" href={`${metoder.passkey_url}/innstillinger/konto#sikkerhet`}>
              {metoder.passkey_url?.replace("https://", "")}
            </a>
            .
          </p>
        )}
      </div>
    </Card>
  );
}
