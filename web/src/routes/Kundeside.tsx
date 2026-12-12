// Kundesiden: kunden (privatperson, borettslag, butikk) ser stedene sine og når de sist ble brøytet,
// og kan be om en ekstra tur eller sende en melding. Bygget for mobil først.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { Velger } from "../Velger";
import { api, orgStore } from "../lib/api";
import { krev } from "../lib/drift";
import { Badge, ErrorText, PrimaryButton, SecondaryButton, TextArea } from "../ui";

const statusTekst: Record<string, { tekst: string; tone: "neutral" | "info" | "ok" | "warn" }> = {
  apen: { tekst: "Mottatt", tone: "neutral" },
  pagar: { tekst: "Under arbeid", tone: "info" },
  utfort: { tekst: "Utført", tone: "ok" },
  avbrutt: { tekst: "Lukket", tone: "warn" },
};

const tid = (iso: string) => new Date(iso).toLocaleString("nb-NO", { dateStyle: "medium", timeStyle: "short" });

/** «I dag 06:40», «I går 22:15» eller «3. jan. 06:40». */
function naar(iso: string): string {
  const d = new Date(iso);
  const klokke = d.toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" });
  const dager = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86_400_000);
  if (dager === 0) return `I dag ${klokke}`;
  if (dager === 1) return `I går ${klokke}`;
  return `${d.toLocaleDateString("nb-NO", { day: "numeric", month: "short" })} ${klokke}`;
}

export const kundesideQuery = {
  queryKey: ["kundeside"],
  queryFn: () => krev(api.GET("/api/kundeside")),
  refetchInterval: 60_000,
};

export function Kundeside() {
  const side = useQuery(kundesideQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [skjema, setSkjema] = useState<"ekstra_tur" | "melding" | null>(null);
  const [sted, setSted] = useState("");
  const [melding, setMelding] = useState("");
  const [sendt, setSendt] = useState<string | null>(null);

  const send = useMutation({
    mutationFn: () =>
      krev(
        api.POST("/api/kundeside/foresporsler", {
          body: { site_id: sted, kind: skjema ?? "melding", message: melding.trim() || null },
        }),
      ),
    onSuccess: () => {
      setSendt(skjema === "ekstra_tur" ? "Forespørselen om ekstra tur er sendt." : "Meldingen er sendt.");
      setSkjema(null);
      setMelding("");
      void queryClient.invalidateQueries({ queryKey: ["kundeside"] });
    },
  });

  async function loggUt() {
    await api.POST("/api/auth/logout");
    orgStore.clear();
    queryClient.clear();
    navigate({ to: "/logg-inn" });
  }

  function apne(type: "ekstra_tur" | "melding") {
    setSendt(null);
    setSkjema(type);
    if (!sted && side.data?.sites.length) setSted(side.data.sites[0].id);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (sted && (skjema === "ekstra_tur" || melding.trim())) send.mutate();
  }

  const d = side.data;
  return (
    <div className="min-h-full bg-bg">
      <main className="mx-auto flex max-w-lg flex-col gap-5 px-4 py-6 sm:py-10">
        <div className="flex items-center justify-between gap-3">
          <div className="text-sm text-muted break-words">{d?.company.name}</div>
          <button onClick={loggUt} className="min-h-12 rounded-control px-3 text-muted hover:bg-raised">
            Logg ut
          </button>
        </div>

        {side.isPending && <p className="text-muted">Henter …</p>}
        {side.isError && (
          <div className="space-y-2 rounded-card border border-line bg-surface p-5">
            <h1 className="text-2xl font-extrabold">Fant ikke kundesiden</h1>
            <p className="text-muted">{side.error.message}</p>
          </div>
        )}

        {d && (
          <>
            <h1 className="text-3xl font-extrabold break-words">{d.customer_name}</h1>

            <section className="space-y-2">
              {d.sites.length === 0 && (
                <p className="rounded-card border border-line bg-surface p-5 text-muted">
                  Ingen steder er registrert på deg ennå.
                </p>
              )}
              {d.sites.map((s) => (
                <div key={s.id} className="rounded-card border border-line bg-surface p-4">
                  <div className="font-semibold break-words">{s.name}</div>
                  {s.address && <div className="text-sm text-muted break-words">{s.address}</div>}
                  <div className="mt-2 text-sm">
                    <span className="text-muted">Sist brøytet: </span>
                    <span className="font-semibold">{s.last_done_at ? naar(s.last_done_at) : "Ikke registrert ennå"}</span>
                  </div>
                </div>
              ))}
            </section>

            {sendt && <p className="rounded-card bg-ok-bg p-4 font-semibold text-ok">{sendt}</p>}

            {d.sites.length > 0 && !skjema && (
              <div className="space-y-3">
                <PrimaryButton onClick={() => apne("ekstra_tur")}>Be om ekstra tur</PrimaryButton>
                <SecondaryButton onClick={() => apne("melding")} className="w-full">
                  Send melding
                </SecondaryButton>
              </div>
            )}

            {skjema && (
              <form onSubmit={onSubmit} className="space-y-4 rounded-card border border-line bg-surface p-5">
                <h2 className="text-xl font-extrabold">{skjema === "ekstra_tur" ? "Be om ekstra tur" : "Send melding"}</h2>
                {d.sites.length > 1 && (
                  <Velger
                    etikett="Sted"
                    valg={d.sites.map((s) => ({ id: s.id, navn: s.name, detalj: s.address ?? undefined }))}
                    verdi={sted}
                    onVelg={setSted}
                  />
                )}
                <TextArea
                  label={skjema === "ekstra_tur" ? "Kommentar (valgfritt)" : "Melding"}
                  value={melding}
                  onChange={(e) => setMelding(e.target.value)}
                  rows={3}
                  maxLength={2000}
                  required={skjema === "melding"}
                  placeholder={
                    skjema === "ekstra_tur"
                      ? "For eksempel: Brøytekanten sperrer porten."
                      : "Skriv det du vil si til brøyteren."
                  }
                />
                <ErrorText>{send.error?.message}</ErrorText>
                <PrimaryButton type="submit" disabled={send.isPending || !sted || (skjema === "melding" && !melding.trim())}>
                  {send.isPending ? "Sender …" : "Send"}
                </PrimaryButton>
                <SecondaryButton type="button" onClick={() => setSkjema(null)} className="w-full">
                  Avbryt
                </SecondaryButton>
              </form>
            )}

            {d.requests.length > 0 && (
              <section className="space-y-2">
                <h2 className="text-lg font-extrabold">Dine forespørsler</h2>
                {d.requests.map((r) => {
                  const merke = statusTekst[r.status] ?? statusTekst.apen;
                  return (
                    <div key={r.id} className="space-y-2 rounded-card border border-line bg-surface p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="font-semibold break-words">{r.title}</div>
                        <Badge tone={merke.tone}>{merke.tekst}</Badge>
                      </div>
                      {r.message && <p className="break-words whitespace-pre-wrap">{r.message}</p>}
                      <div className="text-sm text-muted">Sendt {tid(r.created_at)}</div>
                      {r.reply && (
                        <div className="rounded-control bg-raised p-3">
                          <div className="text-sm text-muted">Svar fra {d.company.name}</div>
                          <p className="break-words whitespace-pre-wrap">{r.reply}</p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </section>
            )}

            {d.visits.length > 0 && (
              <section className="space-y-2">
                <h2 className="text-lg font-extrabold">Siste besøk</h2>
                <ul className="divide-y divide-line rounded-card border border-line bg-surface">
                  {d.visits.map((v, i) => (
                    <li key={`${v.site_id}-${i}`} className="flex justify-between gap-3 px-4 py-3">
                      <span className="break-words">{v.site_name}</span>
                      <span className="whitespace-nowrap text-muted">{naar(v.done_at)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {(d.company.phone || d.company.email) && (
              <p className="text-sm text-muted">
                Haster det? Kontakt {d.company.name}
                {d.company.phone && (
                  <>
                    {" "}på <a className="font-semibold text-link underline" href={`tel:${d.company.phone}`}>{d.company.phone}</a>
                  </>
                )}
                {d.company.email && (
                  <>
                    {d.company.phone ? " eller " : " på "}
                    <a className="font-semibold text-link underline" href={`mailto:${d.company.email}`}>{d.company.email}</a>
                  </>
                )}
                .
              </p>
            )}
          </>
        )}
      </main>
    </div>
  );
}
