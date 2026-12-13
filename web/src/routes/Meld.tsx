// Offentlig feilmelding fra en QR-kode på stedet, uten innlogging. Åpnes nesten alltid på mobil.
// Etter innsending får man en kvitteringslenke der man kan følge saken.
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { krev } from "../lib/drift";
import { kvitteringRoute, meldRoute } from "../router";
import { Badge, ErrorText, Field, PrimaryButton, TextArea } from "../ui";

const stedQuery = (token: string) => ({
  queryKey: ["feilmelding", token],
  queryFn: () => krev(api.GET("/api/feilmelding/{token}", { params: { path: { token } } })),
  retry: false,
});

export function Meld() {
  const { token } = meldRoute.useParams();
  const sted = useQuery(stedQuery(token));
  const [beskrivelse, setBeskrivelse] = useState("");
  const [navn, setNavn] = useState("");
  const [kontakt, setKontakt] = useState("");
  const [nettsted, setNettsted] = useState("");

  const send = useMutation({
    mutationFn: () =>
      krev(
        api.POST("/api/feilmelding/{token}", {
          params: { path: { token } },
          body: { description: beskrivelse, name: navn || null, contact: kontakt || null, nettsted: nettsted || null },
        }),
      ),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (beskrivelse.trim().length >= 3) send.mutate();
  }

  const kvittering = send.data ? `${window.location.origin}/meld/kvittering/${send.data.receipt}` : null;

  return (
    <div className="min-h-full bg-bg">
      <main className="mx-auto flex min-h-full max-w-lg flex-col gap-5 px-4 py-6 sm:py-10">
        {sted.isPending && <p className="text-muted">Henter …</p>}

        {sted.isError && (
          <div className="space-y-3 rounded-card border border-line bg-surface p-5">
            <h1 className="text-2xl font-extrabold">Koden virker ikke</h1>
            <p className="text-muted">Den kan være byttet ut. Si fra til den som har ansvar for stedet.</p>
          </div>
        )}

        {sted.data && !kvittering && (
          <>
            <header className="space-y-1">
              <div className="text-sm text-muted">{sted.data.org_name}</div>
              <h1 className="text-3xl font-extrabold break-words">Meld feil</h1>
              <p className="text-lg font-semibold break-words">{sted.data.site_name}</p>
            </header>
            <form onSubmit={onSubmit} className="space-y-4 rounded-card border border-line bg-surface p-5">
              <TextArea
                label="Hva er feil?"
                value={beskrivelse}
                onChange={(e) => setBeskrivelse(e.target.value)}
                rows={4}
                required
                minLength={3}
                maxLength={4000}
                placeholder="For eksempel: Lyset i trappen i 2. etasje virker ikke."
              />
              <Field label="Navn (valgfritt)" value={navn} onChange={(e) => setNavn(e.target.value)} maxLength={120} autoComplete="name" />
              <Field
                label="E-post eller telefon (valgfritt)"
                value={kontakt}
                onChange={(e) => setKontakt(e.target.value)}
                maxLength={200}
                autoComplete="email"
              />
              {/* Skjult for mennesker. Roboter fyller ut alt. */}
              <input
                type="text"
                name="nettsted"
                tabIndex={-1}
                autoComplete="off"
                aria-hidden="true"
                value={nettsted}
                onChange={(e) => setNettsted(e.target.value)}
                className="absolute -left-[9999px] h-0 w-0 opacity-0"
              />
              <p className="text-sm text-muted">
                Skriv e-post hvis du vil ha beskjed når saken er utført. Navn og kontaktinfo brukes bare til å følge
                opp denne meldingen.
              </p>
              <ErrorText>{send.error?.message}</ErrorText>
              <PrimaryButton type="submit" disabled={send.isPending || beskrivelse.trim().length < 3}>
                {send.isPending ? "Sender …" : "Send melding"}
              </PrimaryButton>
            </form>
          </>
        )}

        {kvittering && (
          <div className="space-y-4 rounded-card border border-line bg-surface p-5">
            <h1 className="text-2xl font-extrabold">Takk, meldingen er sendt</h1>
            <p>Du kan følge saken på denne lenken. Ta vare på den, for eksempel med et bokmerke eller et skjermbilde.</p>
            <a href={kvittering} className="block break-all font-semibold text-link underline">
              {kvittering}
            </a>
          </div>
        )}
      </main>
    </div>
  );
}

const statusTekst: Record<string, { tekst: string; tone: "neutral" | "info" | "ok" | "warn" }> = {
  apen: { tekst: "Mottatt", tone: "neutral" },
  pagar: { tekst: "Under arbeid", tone: "info" },
  utfort: { tekst: "Utført", tone: "ok" },
  avbrutt: { tekst: "Lukket", tone: "warn" },
};

const tid = (iso: string) => new Date(iso).toLocaleString("nb-NO", { dateStyle: "medium", timeStyle: "short" });

export function Kvittering() {
  const { receipt } = kvitteringRoute.useParams();
  const status = useQuery({
    queryKey: ["feilmelding-kvittering", receipt],
    queryFn: () => krev(api.GET("/api/feilmelding/kvittering/{receipt}", { params: { path: { receipt } } })),
    retry: false,
    refetchInterval: 60_000,
  });
  const s = status.data;
  const merke = s ? (statusTekst[s.status] ?? statusTekst.apen) : null;

  return (
    <div className="min-h-full bg-bg">
      <main className="mx-auto flex min-h-full max-w-lg flex-col gap-5 px-4 py-6 sm:py-10">
        {status.isPending && <p className="text-muted">Henter …</p>}
        {status.isError && (
          <div className="space-y-3 rounded-card border border-line bg-surface p-5">
            <h1 className="text-2xl font-extrabold">Fant ikke meldingen</h1>
            <p className="text-muted">Sjekk at du har hele lenken.</p>
          </div>
        )}
        {s && merke && (
          <>
            <header className="space-y-1">
              <div className="text-sm text-muted">{s.org_name}</div>
              <h1 className="text-3xl font-extrabold">Din melding</h1>
              {s.site_name && <p className="text-lg font-semibold break-words">{s.site_name}</p>}
            </header>
            <section className="space-y-4 rounded-card border border-line bg-surface p-5">
              <Badge tone={merke.tone}>{merke.tekst}</Badge>
              {s.description && <p className="whitespace-pre-wrap break-words">{s.description}</p>}
              <dl className="space-y-1 text-sm">
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">Meldt</dt>
                  <dd>{tid(s.reported_at)}</dd>
                </div>
                {s.started_at && (
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted">Påbegynt</dt>
                    <dd>{tid(s.started_at)}</dd>
                  </div>
                )}
                {s.completed_at && (
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted">Utført</dt>
                    <dd>{tid(s.completed_at)}</dd>
                  </div>
                )}
              </dl>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
