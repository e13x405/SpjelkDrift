// Offentlig side der kunden signerer avtalen, uten innlogging. Åpnes ofte fra SMS, så den er laget for mobil først.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Ikon } from "../ikoner";
import { offentligPdfUrl, offentligQuery, partNavn, signerSomKunde, tidspunkt } from "../lib/avtaler";
import { signerRoute } from "../router";
import { Badge, ErrorText, Field, PrimaryButton } from "../ui";

export function Signer() {
  const { token } = signerRoute.useParams();
  const queryClient = useQueryClient();
  const signering = useQuery(offentligQuery(token));
  const [navn, setNavn] = useState("");
  const [godtar, setGodtar] = useState(false);

  const signer = useMutation({
    mutationFn: () => signerSomKunde(token, navn),
    onSuccess: (s) => queryClient.setQueryData(offentligQuery(token).queryKey, s),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (navn.trim() && godtar) signer.mutate();
  }

  const s = signering.data;
  const pdf = offentligPdfUrl(token);

  return (
    <div className="min-h-full bg-bg">
      <main className="mx-auto flex min-h-full max-w-lg flex-col gap-5 px-4 py-6 sm:py-10">
        {signering.isPending && <p className="text-muted">Henter avtalen …</p>}

        {signering.isError && (
          <div className="space-y-3 rounded-card border border-line bg-surface p-5">
            <h1 className="text-2xl font-extrabold">Lenken virker ikke</h1>
            <p className="text-muted">
              Den kan være utløpt eller erstattet av en ny. Be den som sendte deg lenken om en ny.
            </p>
          </div>
        )}

        {s && (
          <>
            <header className="space-y-1">
              <div className="text-sm text-muted">Avtale fra</div>
              <h1 className="text-3xl font-extrabold break-words">{s.org_name}</h1>
            </header>

            <section className="space-y-3 rounded-card border border-line bg-surface p-5">
              <div>
                <div className="text-sm text-muted">Avtale</div>
                <div className="text-lg font-semibold break-words">{s.agreement_name}</div>
              </div>
              <div>
                <div className="text-sm text-muted">Til</div>
                <div className="font-semibold break-words">{s.customer_name}</div>
              </div>
              <a
                href={pdf}
                target="_blank"
                rel="noopener"
                className="flex min-h-12 items-center justify-center gap-2 rounded-control border border-line px-4 font-semibold text-link hover:bg-raised"
              >
                <Ikon navn="dokument" />
                {s.complete ? "Åpne den signerte avtalen" : "Les avtalen (PDF)"}
              </a>
              {s.signatures.length > 0 && (
                <ul className="space-y-1 border-t border-line pt-3 text-sm">
                  {s.signatures.map((sig) => (
                    <li key={sig.party + sig.signed_at}>
                      <span className="text-muted">{partNavn(sig.party)}:</span> {sig.signer_name}, {tidspunkt(sig.signed_at)}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {s.customer_signed ? (
              <section className="space-y-3 rounded-card border border-line bg-surface p-5">
                <Badge tone="ok">Signert</Badge>
                <h2 className="text-2xl font-extrabold">Takk, avtalen er signert</h2>
                <p className="text-muted">
                  {s.complete
                    ? "Begge parter har signert. Last ned avtalen og ta vare på den."
                    : `${s.org_name} signerer også. Du kan laste ned avtalen her når begge har signert.`}
                </p>
                <a
                  href={pdf}
                  download={s.filename}
                  className="flex h-14 items-center justify-center gap-2 rounded-control bg-action px-5 font-semibold text-on-action"
                >
                  Last ned avtalen
                </a>
              </section>
            ) : (
              <form onSubmit={onSubmit} className="space-y-4 rounded-card border border-line bg-surface p-5">
                <h2 className="text-xl font-bold">Signer avtalen</h2>
                <Field
                  label="Fullt navn"
                  value={navn}
                  onChange={(e) => setNavn(e.target.value)}
                  autoComplete="name"
                  autoCapitalize="words"
                  required
                />
                <label className="flex min-h-12 cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    checked={godtar}
                    onChange={(e) => setGodtar(e.target.checked)}
                    className="mt-0.5 size-6 shrink-0 accent-link"
                  />
                  <span>Jeg har lest og godtar avtalen</span>
                </label>
                <ErrorText>{signer.error?.message}</ErrorText>
                <PrimaryButton type="submit" disabled={!navn.trim() || !godtar || signer.isPending}>
                  <span className="inline-flex items-center gap-2">
                    <Ikon navn="signer" />
                    {signer.isPending ? "Signerer …" : "Signer"}
                  </span>
                </PrimaryButton>
                <p className="text-xs text-muted">
                  Vi lagrer navnet ditt, tidspunktet og IP-adressen du signerer fra som bevis på signeringen.
                </p>
              </form>
            )}
          </>
        )}

        <footer className="mt-auto pt-6 text-center text-xs text-muted">Sendt med SpjelkDrift</footer>
      </main>
    </div>
  );
}
