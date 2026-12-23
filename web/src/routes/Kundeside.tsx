// Kundesiden: kunden (privatperson, borettslag, butikk) ser stedene sine og når de sist ble brøytet,
// og kan be om en ekstra tur eller sende en melding. Bygget for mobil først.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { Velger } from "../Velger";
import { api, orgStore } from "../lib/api";
import { krev } from "../lib/drift";
import { meQuery } from "../lib/queries";
import { ForsteGangPassord } from "./ForsteGangPassord";
import { leggBildePaForesporsel } from "../lib/kjerne";
import { Ikon } from "../ikoner";
import { LogoBunn, SkjaerStrek } from "../Skjaer";
import { Badge, ErrorText, PrimaryButton, SecondaryButton, Switch, TextArea } from "../ui";
import { datoOgKlokke, klokke } from "../lib/tekst";

const statusTekst: Record<string, { tekst: string; tone: "neutral" | "info" | "ok" | "warn" }> = {
  apen: { tekst: "Mottatt", tone: "neutral" },
  pagar: { tekst: "Under arbeid", tone: "info" },
  utfort: { tekst: "Utført", tone: "ok" },
  avbrutt: { tekst: "Lukket", tone: "warn" },
};

const kroner = new Intl.NumberFormat("nb-NO", { style: "currency", currency: "NOK", maximumFractionDigits: 0 });

/** Åpner en PDF eller fil fra API-et i en ny fane. Fanen åpnes før kallet, ellers stopper nettleseren den. */
async function apneFil(hent: () => Promise<{ data?: unknown; response: Response }>) {
  const fane = window.open("", "_blank");
  const { data, response } = await hent();
  if (!response.ok || !data) {
    fane?.close();
    throw new Error(`Kunne ikke åpne dokumentet (${response.status})`);
  }
  const url = URL.createObjectURL(data as Blob);
  if (fane) fane.location.href = url;
  else window.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
}

const apneDokument = (id: string) =>
  apneFil(() => api.GET("/api/kundeside/dokumenter/{id}", { params: { path: { id } }, parseAs: "blob" }));

const apneBrannperm = (site_id: string) =>
  apneFil(() => api.GET("/api/kundeside/brannperm/{site_id}", { params: { path: { site_id } }, parseAs: "blob" }));

const apneArbeidsrapport = (id: string) =>
  apneFil(() => api.GET("/api/kundeside/arbeid/{id}/rapport", { params: { path: { id } }, parseAs: "blob" }));

const apneKontrollrapport = (id: string) =>
  apneFil(() => api.GET("/api/kundeside/runder/{id}/rapport", { params: { path: { id } }, parseAs: "blob" }));

const apneBroyterapport = () => apneFil(() => api.GET("/api/kundeside/broyterapport", { parseAs: "blob" }));

const dato = (d: string) => new Date(d).toLocaleDateString("nb-NO", { dateStyle: "medium" });
const overEttAr = (d: string) => Date.now() - new Date(d).getTime() > 365 * 86_400_000;

const tid = (iso: string) => datoOgKlokke(iso, { dateStyle: "medium" });

/** «I dag 06.40», «I går 22.15» eller «3. jan. 06.40». */
function naar(iso: string): string {
  const d = new Date(iso);
  const dager = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86_400_000);
  if (dager === 0) return `I dag ${klokke(iso)}`;
  if (dager === 1) return `I går ${klokke(iso)}`;
  return `${d.toLocaleDateString("nb-NO", { day: "numeric", month: "short" })} ${klokke(iso)}`;
}

export const kundesideQuery = {
  queryKey: ["kundeside"],
  queryFn: () => krev(api.GET("/api/kundeside")),
  refetchInterval: 60_000,
};

export function Kundeside() {
  const me = useQuery(meQuery);
  if (me.data?.must_change_password) return <ForsteGangPassord navn={me.data.user.name} />;
  return <KundesideInnhold />;
}

function KundesideInnhold() {
  const side = useQuery(kundesideQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [skjema, setSkjema] = useState<"ekstra_tur" | "melding" | null>(null);
  const [sted, setSted] = useState("");
  const [melding, setMelding] = useState("");
  const [bilder, setBilder] = useState<File[]>([]);
  const [sendt, setSendt] = useState<string | null>(null);
  const [dokFeil, setDokFeil] = useState<string | null>(null);
  const [brannFeil, setBrannFeil] = useState<string | null>(null);

  const send = useMutation({
    mutationFn: async () => {
      const r = await krev(
        api.POST("/api/kundeside/foresporsler", {
          body: { site_id: sted, kind: skjema ?? "melding", message: melding.trim() || null },
        }),
      );
      // Bildene sendes etter forespørselen. Feiler de, står forespørselen likevel.
      let feil = 0;
      for (const f of bilder) await leggBildePaForesporsel(r.id, f).catch(() => feil++);
      return feil;
    },
    onSuccess: (feil) => {
      const tekst = skjema === "ekstra_tur" ? "Forespørselen om ekstra tur er sendt." : "Meldingen er sendt.";
      setSendt(feil ? `${tekst} ${feil === 1 ? "Ett bilde" : `${feil} bilder`} kom ikke med.` : tekst);
      setBilder([]);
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
      <main className="mx-auto flex min-h-screen max-w-lg flex-col gap-5 px-4 pt-4 pb-6 sm:pb-10">
        {/* Samme topp og bunn som siden kunden får lenke til når stedet er ferdig. */}
        <div className="-mx-4 sm:mx-0">
          <SkjaerStrek />
        </div>
        <div className="flex items-center justify-between gap-3">
          <div className="text-sm text-muted break-words">{d?.company.name}</div>
          <button onClick={loggUt} className="min-h-12 rounded-control px-3 text-muted hover:bg-raised">
            Logg ut
          </button>
        </div>

        {side.isPending && <p className="text-muted">Henter …</p>}
        {side.isError && (
          <div className="space-y-2 rounded-card bg-surface p-5">
            <h1 className="text-2xl font-semibold">Fant ikke kundesiden</h1>
            <p className="text-muted">{side.error.message}</p>
          </div>
        )}

        {d && (
          <>
            <h1 className="text-3xl font-semibold break-words">{d.customer_name}</h1>

            {d.sites.length === 0 ? (
              <p className="rounded-card bg-surface p-5 text-muted">Ingen steder er registrert på deg ennå.</p>
            ) : (
              <Status sites={d.sites} varsel={d.visit_messages ? d.notify_visits : null} />
            )}

            {sendt && <p className="rounded-card bg-ok-bg p-4 font-semibold text-ok">{sendt}</p>}

            {d.sites.length > 0 && !skjema && (
              <div className="space-y-3">
                <PrimaryButton onClick={() => apne("ekstra_tur")}>Be om brøyting</PrimaryButton>
                <SecondaryButton onClick={() => apne("melding")} className="w-full">
                  Send melding
                </SecondaryButton>
              </div>
            )}

            {skjema && (
              <form onSubmit={onSubmit} className="space-y-4 rounded-card bg-surface p-5">
                <h2 className="text-xl font-semibold">{skjema === "ekstra_tur" ? "Be om brøyting" : "Send melding"}</h2>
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
                <div className="space-y-2">
                  {bilder.length > 0 && (
                    <ul className="flex flex-wrap gap-2">
                      {bilder.map((f, i) => (
                        <li key={i} className="relative">
                          <Forhand fil={f} />
                          <button
                            type="button"
                            aria-label="Fjern bildet"
                            onClick={() => setBilder((b) => b.filter((_, j) => j !== i))}
                            className="absolute -top-2 -right-2 grid size-8 place-items-center rounded-full border border-line bg-surface text-muted"
                          >
                            <Ikon navn="fjern" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {bilder.length < 5 && (
                    <label className="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-control px-3 font-semibold text-link hover:bg-raised">
                      <Ikon navn="pluss" />
                      Legg ved bilde
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        className="sr-only"
                        onChange={(e) => {
                          const nye = [...(e.target.files ?? [])];
                          setBilder((b) => [...b, ...nye].slice(0, 5));
                          e.target.value = "";
                        }}
                      />
                    </label>
                  )}
                </div>
                <ErrorText>{send.error?.message}</ErrorText>
                <PrimaryButton type="submit" disabled={send.isPending || !sted || (skjema === "melding" && !melding.trim())}>
                  {send.isPending ? "Sender …" : "Send"}
                </PrimaryButton>
                <SecondaryButton type="button" onClick={() => { setSkjema(null); setBilder([]); }} className="w-full">
                  Avbryt
                </SecondaryButton>
              </form>
            )}

            {d.requests.length > 0 && (
              <section className="space-y-2">
                <h2 className="text-lg font-semibold">Meldinger</h2>
                {d.requests.map((r) => {
                  const merke = statusTekst[r.status] ?? statusTekst.apen;
                  return (
                    <div key={r.id} className="space-y-2 rounded-card bg-surface p-4">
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

            <Mer tittel="Historikk og rapporter" vis={d.visits.length > 0 || d.work.length > 0 || d.rounds.length > 0}>
            {d.visits.length > 0 && (
              <section className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-semibold">Siste besøk</h2>
                  <button
                    type="button"
                    onClick={() => apneBroyterapport().catch((e: Error) => setDokFeil(e.message))}
                    className="-mx-3 min-h-12 rounded-control px-3 text-left font-semibold text-link hover:bg-raised"
                  >
                    Brøyterapport for sesongen (PDF)
                  </button>
                </div>
                {dokFeil && <ErrorText>{dokFeil}</ErrorText>}
                <ul className="divide-y divide-line rounded-card bg-bg">
                  {d.visits.map((v, i) => (
                    <li key={`${v.site_id}-${i}`} className="flex justify-between gap-3 px-4 py-3">
                      <span className="break-words">{v.site_name}</span>
                      <span className="whitespace-nowrap text-muted">{naar(v.done_at)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {d.rounds.length > 0 && (
              <section className="space-y-2">
                <h2 className="text-lg font-semibold">Kontroll av brannutstyret</h2>
                <p className="text-sm text-muted">Rapportene dokumenterer egenkontrollen. Vis dem fram ved tilsyn.</p>
                {d.visits.length === 0 && dokFeil && <ErrorText>{dokFeil}</ErrorText>}
                <ul className="divide-y divide-line rounded-card bg-bg">
                  {d.rounds.map((r) => (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() => apneKontrollrapport(r.id).catch((e: Error) => setDokFeil(e.message))}
                        className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-raised"
                        title="Åpne kontrollrapport (PDF)"
                      >
                        <span className="min-w-0 break-words">
                          {r.checked} enheter kontrollert
                          {r.deviations > 0 && <span className="text-crit"> · {r.deviations} må følges opp</span>}
                          {d.sites.length > 1 && <span className="text-muted"> · {r.site_name}</span>}
                        </span>
                        <span className="flex shrink-0 items-center gap-2 whitespace-nowrap text-muted">
                          {naar(r.started_at)}
                          <Ikon navn="dokument" />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {d.work.length > 0 && (
              <section className="space-y-2">
                <h2 className="text-lg font-semibold">Utført arbeid</h2>
                <p className="text-sm text-muted">Trykk på en jobb for å åpne rapporten med sjekkliste og bilder.</p>
                <ul className="divide-y divide-line rounded-card bg-bg">
                  {d.work.map((w) => (
                    <li key={w.id}>
                      <button
                        type="button"
                        onClick={() => apneArbeidsrapport(w.id).catch((e: Error) => setDokFeil(e.message))}
                        className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-raised"
                        title="Åpne arbeidsrapport (PDF)"
                      >
                        <span className="min-w-0 break-words">
                          {w.title}
                          {w.site_name && d.sites.length > 1 && <span className="text-muted"> · {w.site_name}</span>}
                        </span>
                        <span className="flex shrink-0 items-center gap-2 whitespace-nowrap text-muted">
                          {naar(w.completed_at)}
                          <Ikon navn="dokument" />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            </Mer>

            <Mer tittel="Eiendommen" vis={d.maintenance.length > 0 || d.fire.length > 0 || d.documents.length > 0}>
            {d.maintenance.length > 0 && (
              <section className="space-y-2">
                <h2 className="text-lg font-semibold">Vedlikeholdsplan</h2>
                {[...new Set(d.maintenance.map((m) => m.planned_year))].map((ar) => {
                  const liste = d.maintenance.filter((m) => m.planned_year === ar);
                  const sum = liste.filter((m) => m.status !== "utfort").reduce((s, m) => s + (m.estimated_cost_ore ?? 0), 0);
                  return (
                    <div key={ar} className="rounded-card bg-bg">
                      <div className="flex justify-between px-4 pt-3 font-semibold">
                        <span>{ar}</span>
                        {sum > 0 && <span className="text-muted">{kroner.format(sum / 100)}</span>}
                      </div>
                      <ul className="divide-y divide-line">
                        {liste.map((m) => (
                          <li key={m.id} className="flex items-start justify-between gap-3 px-4 py-3">
                            <span className="min-w-0 break-words">
                              {m.title}
                              {d.sites.length > 1 && <span className="text-muted"> · {m.site_name}</span>}
                            </span>
                            {m.status === "utfort" ? (
                              <Badge tone="ok">Utført</Badge>
                            ) : m.status === "utsatt" ? (
                              <Badge tone="warn">Utsatt</Badge>
                            ) : m.estimated_cost_ore ? (
                              <span className="whitespace-nowrap text-muted">{kroner.format(m.estimated_cost_ore / 100)}</span>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </section>
            )}

            {d.fire.length > 0 && (
              <section className="space-y-2">
                <h2 className="text-lg font-semibold">Brannvern</h2>
                <ErrorText>{brannFeil}</ErrorText>
                {d.fire.map((f) => (
                  <div key={f.site_id} className="space-y-3 rounded-card bg-bg p-4">
                    {d.fire.length > 1 && <p className="font-semibold">{f.site_name}</p>}
                    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                      <dt className="text-muted">Brannansvarlig</dt>
                      <dd>{f.responsible_name ?? "Ikke satt"}</dd>
                      <dt className="text-muted">Siste øvelse</dt>
                      <dd className={!f.last_drill || overEttAr(f.last_drill) ? "font-semibold text-warn" : undefined}>
                        {f.last_drill ? dato(f.last_drill) : "Ingen ført"}
                        {f.last_drill && overEttAr(f.last_drill) && " (over ett år siden)"}
                      </dd>
                      <dt className="text-muted">Neste kontroll</dt>
                      <dd>{f.next_control ? dato(f.next_control) : "Ikke planlagt"}</dd>
                      <dt className="text-muted">Åpne avvik</dt>
                      <dd className={f.open_deviations > 0 ? "font-semibold text-warn" : undefined}>{f.open_deviations}</dd>
                    </dl>
                    <button
                      onClick={() => apneBrannperm(f.site_id).catch((e: Error) => setBrannFeil(e.message))}
                      className="min-h-12 w-full rounded-control border border-line bg-bg px-4 font-semibold hover:bg-raised"
                    >
                      Last ned brannperm (PDF)
                    </button>
                  </div>
                ))}
              </section>
            )}

            {d.documents.length > 0 && (
              <section className="space-y-2">
                <h2 className="text-lg font-semibold">Dokumenter</h2>
                <ErrorText>{dokFeil}</ErrorText>
                <ul className="divide-y divide-line rounded-card bg-bg">
                  {d.documents.map((doc) => (
                    <li key={doc.id}>
                      <button
                        onClick={() => apneDokument(doc.id).catch((e: Error) => setDokFeil(e.message))}
                        className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-raised"
                      >
                        <span className="min-w-0 break-words font-semibold text-link underline">{doc.title}</span>
                        <span className="whitespace-nowrap text-sm text-muted">
                          {[doc.category, d.sites.length > 1 ? doc.site_name : null].filter(Boolean).join(" · ")}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            </Mer>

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
        <LogoBunn>Levert med</LogoBunn>
      </main>
    </div>
  );
}

type Sted = Awaited<ReturnType<typeof kundesideQuery.queryFn>>["sites"][number];

/** Statuskortet øverst: når det sist ble brøytet, om brøyteren er på vei, stedene og varselbryteren (når bedriften
 *  sender meldinger). */
function Status({ sites, varsel }: { sites: Sted[]; varsel: boolean | null }) {
  const siste = sites.map((s) => s.last_done_at).filter((t): t is string => !!t).sort().at(-1);
  const paVei = sites.some((s) => s.in_progress);
  return (
    <section className="flex flex-col gap-3 rounded-card bg-surface p-5">
      <div>{paVei ? <Badge tone="info">Brøyteren er på vei</Badge> : siste ? <Badge tone="ok">Brøytet</Badge> : null}</div>
      <div className="text-3xl font-semibold">{siste ? naar(siste) : "Ikke brøytet ennå"}</div>
      {sites.length > 1 ? (
        <ul className="divide-y divide-line text-sm">
          {sites.map((s) => (
            <li key={s.id} className="flex justify-between gap-3 py-2">
              <span className="break-words">{s.name}</span>
              <span className="whitespace-nowrap text-muted">{s.in_progress ? "På vei" : s.last_done_at ? naar(s.last_done_at) : "Ikke ennå"}</span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="text-muted break-words">{[sites[0].name, sites[0].address].filter(Boolean).join(", ")}</div>
      )}
      {varsel !== null && <Varsel pa={varsel} />}
    </section>
  );
}

/** En sammenfoldet seksjon, så kundesiden starter med det viktigste. */
function Mer({ tittel, vis, children }: { tittel: string; vis: boolean; children: React.ReactNode }) {
  if (!vis) return null;
  return (
    <details className="group rounded-card bg-surface">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between px-4 font-semibold">
        {tittel}
        <Ikon navn="ned" className="text-muted group-open:rotate-180" />
      </summary>
      <div className="space-y-5 border-t border-line p-4">{children}</div>
    </details>
  );
}

/** Kunden slår selv av eller på beskjed når stedene er brøytet. */
function Varsel({ pa }: { pa: boolean }) {
  const queryClient = useQueryClient();
  const lagre = useMutation({
    mutationFn: (notify_visits: boolean) => krev(api.PUT("/api/kundeside/varsel", { body: { notify_visits } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["kundeside"] }),
  });
  const verdi = lagre.isPending ? !!lagre.variables : pa;
  return (
    <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
      <div className="min-w-0">
        <div className="font-semibold">Gi meg beskjed når stedet er ferdig</div>
        <div className="text-sm text-muted">E-post og varsel på telefonen når sjåføren har meldt stedene ferdige.</div>
        <ErrorText>{lagre.error?.message}</ErrorText>
      </div>
      <Switch checked={verdi} onChange={(v) => lagre.mutate(v)} label="Gi meg beskjed når stedet er ferdig" disabled={lagre.isPending} />
    </div>
  );
}

/** Liten forhåndsvisning av et bilde som skal sendes. */
function Forhand({ fil }: { fil: File }) {
  const [url] = useState(() => URL.createObjectURL(fil));
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return <img src={url} alt="" className="size-20 rounded-control border border-line object-cover" />;
}
