// Én kunde: kontaktinfo, kundens steder og prisavtaler.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Fragment, useState, type FormEvent, type ReactNode } from "react";
import { Ikon } from "../../ikoner";
import { Adressesok } from "../../kart/Adressesok";
import { useApper } from "../../lib/apper";
import { avtaltTekst, gjeldendeAvtaler } from "../../lib/avtaler";
import { alleKunderQuery, avtalerQuery, kunderQuery, lagreKunde, leggIListe, ruterQuery, stederQuery } from "../../lib/drift";
import { arbeidMerke, arbeidValg, linjeTekst, ruteTekst, sistTekst, stedTypeNavn } from "../../lib/tekst";
import type { Arbeid, Avtale, Kunde as KundeT, Sted } from "../../lib/typer";
import { kundeRoute } from "../../router";
import { Badge, Card, Empty, ErrorText, Field, hovedKnappKlasse, Laster, MedSidekolonne, PageHeader, PrimaryButton, SecondaryButton, Switch, Telefon, TextArea, TextButton, Tom, Utvid } from "../../ui";
import { orgQuery } from "../../lib/queries";
import { api } from "../../lib/api";
import { lagreFil } from "../../lib/kjerne";
import { kundemeldingQuery } from "../Kundemelding";
import { appRoute } from "../../router";
import { Historikk } from "../Historikk";
import { invitasjonerQuery, medlemmerQuery } from "../../lib/brukere";
import { Inviter } from "../Brukere";
import { Valgknapper } from "../../Velger";
import { KundeArbeid } from "./Arbeid";
import { AvtaleDokumenter } from "./AvtaleDokumenter";
import { AvtaleEditor } from "./AvtaleEditor";
import { kundeTyper } from "./felles";

export function Kunde() {
  const { id } = kundeRoute.useParams();
  const kunder = useQuery(kunderQuery);
  const ny = id === "ny";
  const aktiv = kunder.data?.find((k) => k.id === id);
  // En arkivert kunde ligger ikke i den vanlige listen.
  const arkiv = useQuery({ ...alleKunderQuery, enabled: !ny && kunder.isSuccess && !aktiv });
  const kunde = ny ? null : (aktiv ?? arkiv.data?.find((k) => k.id === id));
  if (!ny && !kunde) {
    return kunder.isPending || arkiv.isFetching ? <Laster /> : <ErrorText>{kunder.error?.message ?? arkiv.error?.message ?? "Fant ikke kunden."}</ErrorText>;
  }
  return <KundeSide key={id} kunde={kunde ?? null} />;
}

function KundeSide({ kunde }: { kunde: KundeT | null }) {
  const navigate = useNavigate();
  const { penger, sesong } = useApper();
  const queryClient = useQueryClient();
  const steder = useQuery(stederQuery);
  const avtaler = useQuery(avtalerQuery);
  const [redigerer, setRedigerer] = useState<Avtale | "ny" | null>(null);
  const [type, setType] = useState<KundeT["kind"]>(kunde?.kind ?? "privat");
  const [arbeid, setArbeid] = useState<Arbeid>("begge");
  // Kjente kunder vises til å lese; skjemaet åpnes med «Endre kunden».
  const [endrer, setEndrer] = useState(!kunde);
  const [adresse, setAdresse] = useState(kunde?.address ?? "");

  const lagre = useMutation({
    meta: { melding: "Kunden er lagret" },
    mutationFn: (body: Parameters<typeof lagreKunde>[1]) => lagreKunde(kunde?.id ?? null, body),
    onSuccess: (lagret) => {
      leggIListe(queryClient, "kunder", lagret);
      // En ny kunde går rett videre til det første stedet. «Avbryt» der fører til kunden.
      if (!kunde) navigate({ to: "/steder/$id", params: { id: "ny" }, search: { kunde: lagret.id } });
      else setEndrer(false);
    },
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const tekst = (n: string) => String(f.get(n) ?? "").trim() || null;
    lagre.mutate({
      name: String(f.get("name")).trim(),
      kind: type,
      customer_number: tekst("customer_number"),
      contact_name: tekst("contact_name"),
      email: tekst("email"),
      phone: tekst("phone"),
      address: adresse.trim() || null,
      note: tekst("note"),
      archived: kunde?.archived ?? false,
      // På en kjent kunde velges det rett på siden.
      ...(kunde ? {} : { work: arbeid }),
    });
  }

  const kundensSteder = kunde ? (steder.data ?? []).filter((s) => s.customer_id === kunde.id && !s.archived).sort((a, b) => a.name.localeCompare(b.name, "nb", { numeric: true })) : [];
  const kundensAvtaler = kunde ? (avtaler.data ?? []).filter((a) => a.customer_id === kunde.id && !a.archived) : [];

  const avtalt = avtaltTekst(gjeldendeAvtaler(kundensAvtaler, kunde?.id ?? ""));
  const tilListen = (
    <Link to="/kunder" className="inline-flex min-h-12 items-center text-link hover:underline">
      ‹ Steder og kunder
    </Link>
  );

  if (!kunde || endrer)
    return (
      <div className="space-y-5">
        <PageHeader over={tilListen} title={kunde ? `Endre ${kunde.name}` : "Ny kunde"} />
      <form onSubmit={onSubmit} className="max-w-3xl space-y-4 rounded-card bg-surface p-5">
        <Field label="Navn" name="name" defaultValue={kunde?.name} required autoFocus={!kunde} />
        <Valgknapper etikett="Type" valg={kundeTyper} verdi={type} onVelg={setType} />
        {!kunde && sesong && <Valgknapper etikett="Hva skal gjøres?" valg={arbeidValg} verdi={arbeid} onVelg={setArbeid} />}
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <Field label={type === "privat" ? "Kontaktperson (hvis det er en annen)" : "Kontaktperson"} name="contact_name" maxLength={120} defaultValue={kunde?.contact_name ?? ""} />
          <Field label="Telefon" name="phone" type="tel" defaultValue={kunde?.phone ?? ""} />
          <Field label="E-post" name="email" type="email" defaultValue={kunde?.email ?? ""} />
          <Adressesok etikett={kunde || type !== "privat" ? "Fakturaadresse" : "Adresse"} verdi={adresse} onEndre={setAdresse} />
        </div>
        <Utvid tittel="Kundenummer og notat" open={!!kunde?.customer_number || !!kunde?.note}>
          <div className="space-y-4 pt-2">
            <Field label="Kundenummer i regnskapet" name="customer_number" defaultValue={kunde?.customer_number ?? ""} />
            <TextArea label="Notat" name="note" defaultValue={kunde?.note ?? ""} />
          </div>
        </Utvid>
        <ErrorText>{lagre.error?.message}</ErrorText>
        <div className="flex flex-wrap items-center gap-3">
          <PrimaryButton type="submit" className="px-6 sm:w-auto" disabled={lagre.isPending}>
            {kunde ? "Lagre kunde" : "Lagre og legg inn stedet"}
          </PrimaryButton>
          {kunde && (
            <SecondaryButton className="h-14 w-full sm:w-auto" onClick={() => (setAdresse(kunde.address ?? ""), setEndrer(false))}>
              Avbryt
            </SecondaryButton>
          )}
          {kunde && (
            <SecondaryButton
              className="h-14 w-full sm:ml-auto sm:w-auto"
              disabled={lagre.isPending}
              onClick={() =>
                lagre.mutate({
                  name: kunde.name,
                  kind: kunde.kind,
                  customer_number: kunde.customer_number,
                  contact_name: kunde.contact_name,
                  email: kunde.email,
                  phone: kunde.phone,
                  address: kunde.address,
                  note: kunde.note,
                  archived: !kunde.archived,
                })
              }
            >
              {kunde.archived ? "Hent fra arkivet" : "Arkiver kunden"}
            </SecondaryButton>
          )}
        </div>
      </form>
      </div>
    );

  return (
    <div className="space-y-5">
      <PageHeader over={tilListen} title={kunde.name}>
        <SecondaryButton onClick={() => setEndrer(true)}>Endre kunden</SecondaryButton>
      </PageHeader>
      {avtalt && (
        <p>
          <span className="text-muted">Avtalt:</span> {avtalt}
        </p>
      )}
      <MedSidekolonne
        side={
          <>
            <Opplysninger kunde={kunde} />
            <KundeTilgang kunde={kunde} />
          </>
        }
      >
            {sesong && <KundeArbeid kunde={kunde} steder={kundensSteder} />}
            <KundensSteder kunde={kunde} steder={kundensSteder} lastet={steder.isSuccess} />
            <Card>
              <div className="mb-2 flex min-h-12 items-center justify-between gap-3">
                <h2 className="text-lg font-semibold">Avtale</h2>
                {redigerer === null && (
                  <TextButton onClick={() => setRedigerer("ny")}>
                    <Ikon navn="pluss" />
                    Ny avtale
                  </TextButton>
                )}
              </div>
              {redigerer !== null ? (
                <AvtaleEditor
                  kundeId={kunde.id}
                  avtale={redigerer === "ny" ? null : redigerer}
                  steder={kundensSteder}
                  forrige={sisteAvtale(kundensAvtaler)}
                  ferdig={() => setRedigerer(null)}
                />
              ) : kundensAvtaler.length === 0 ? (
                <Empty>{penger ? "Ingen avtale ennå. Uten avtale blir det ikke noe fakturagrunnlag for kunden." : "Ingen avtale ennå."}</Empty>
              ) : (
                <ul className="divide-y divide-line">
                  {kundensAvtaler.map((a) => (
                    <li key={a.id} className="py-3">
                      <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-semibold">{a.name}</div>
                        <div className="text-sm text-muted">{periode(a)}</div>
                        <ul className="mt-1 space-y-0.5 text-sm">
                          {a.lines.map((l, i) => (
                            <li key={i}>
                              {linjeTekst(l)}
                              {l.site_id && (
                                <span className="text-muted">
                                  {" "}
                                  · {kundensSteder.find((s) => s.id === l.site_id)?.name ?? "ukjent sted"}
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                      <TextButton onClick={() => setRedigerer(a)}>Endre</TextButton>
                      </div>
                      <AvtaleDokumenter avtaleId={a.id} />
                    </li>
                  ))}
                </ul>
              )}
            </Card>
      </MedSidekolonne>
    </div>
  );
}

/** Stedene til kunden, med rute og når de sist ble brøytet. */
function KundensSteder({ kunde, steder, lastet }: { kunde: KundeT; steder: Sted[]; lastet: boolean }) {
  const ruter = useQuery(ruterQuery);
  const rute = (id: string) => (ruter.data ?? []).filter((r) => !r.archived && r.site_ids.includes(id)).map((r) => r.name);
  if (lastet && steder.length === 0)
    return (
      <Tom
        ikon="punkt"
        tittel="Hvor skal det brøytes?"
        handling={
          <Link to="/steder/$id" params={{ id: "ny" }} search={{ kunde: kunde.id }} className={hovedKnappKlasse}>
            <Ikon navn="pluss" />
            Legg inn stedet
          </Link>
        }
      >
        Søk opp adressen eller trykk i kartet. Kunden kan ha så mange steder du vil.
      </Tom>
    );
  return (
    <Card>
      <div className="mb-2 flex min-h-12 items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{steder.length === 1 ? "Stedet" : `${steder.length} steder`}</h2>
        <Link
          to="/steder/$id"
          params={{ id: "ny" }}
          search={{ kunde: kunde.id }}
          className="inline-flex min-h-12 items-center gap-2 rounded-control px-3 font-semibold text-link hover:bg-raised"
        >
          <Ikon navn="pluss" />
          Nytt sted
        </Link>
      </div>
      {steder.length > 0 && <p className="text-right text-[13px] text-muted">Sist brøytet</p>}
      <ul className="divide-y divide-line">
        {steder.map((s) => {
          const mine = rute(s.id);
          return (
            <li key={s.id}>
              <Link to="/steder/$id" params={{ id: s.id }} className="flex min-h-14 items-center justify-between gap-3 py-2 hover:bg-raised">
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{s.name}</span>
                  <span className="block truncate text-sm text-muted">
                    {[stedTypeNavn(s.kind), s.effective_work !== kunde.work && (arbeidMerke(s) ?? "Brøyting og strøing")].filter(Boolean).join(" · ")}
                    {ruter.isSuccess && (mine.length > 0 ? ` · ${ruteTekst(mine)}` : <span className="text-warn"> · Ikke på rute</span>)}
                  </span>
                </span>
                <span className={"tall shrink-0 text-sm " + (s.last_done_at ? "" : "text-muted")}>
                  {s.last_done_at ? sistTekst(s.last_done_at).replace(/^i/, "I") : "Ikke ennå"}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** Hvem hos kunden som kan logge inn på kundesiden, og invitasjon dit. */
function KundeTilgang({ kunde }: { kunde: KundeT }) {
  const medlemmer = useQuery(medlemmerQuery);
  const invitasjoner = useQuery(invitasjonerQuery);
  const [inviterer, setInviterer] = useState(false);
  const har = (medlemmer.data ?? []).filter((m) => m.customer_id === kunde.id);
  const venter = (invitasjoner.data ?? []).filter((i) => i.customer_id === kunde.id);
  // Bare driftsleder og administrator får lese medlemmer; andre ser ikke kortet.
  if (medlemmer.isError) return null;
  if (inviterer) return <Inviter erAdmin={false} lukk={() => setInviterer(false)} kunde={{ id: kunde.id, navn: kunde.name, epost: kunde.email }} />;
  return (
    <Card>
      <div className="mb-2 flex min-h-12 items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Kundesiden</h2>
        <button type="button" onClick={() => setInviterer(true)} className="inline-flex min-h-12 items-center gap-2 rounded-control px-3 font-semibold text-link hover:bg-raised">
          <Ikon navn="pluss" />
          Gi tilgang
        </button>
      </div>
      {har.length === 0 && venter.length === 0 ? (
        <p className="text-muted">Ingen hos kunden har tilgang ennå. Med tilgang ser de stedene sine og kan be om ekstra tur.</p>
      ) : (
        <ul className="divide-y divide-line">
          {har.map((m) => (
            <li key={m.id} className="flex min-h-12 items-center justify-between gap-3 py-2">
              <span>
                <span className="font-semibold">{m.name}</span> <span className="text-sm text-muted">{m.email}</span>
              </span>
              <Badge tone="ok">Har tilgang</Badge>
            </li>
          ))}
          {venter.map((i) => (
            <li key={i.id} className="flex min-h-12 items-center justify-between gap-3 py-2">
              <span className="font-semibold">{i.name || i.email}</span>
              <Badge>Invitert</Badge>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const dato = (d: string) => new Date(d).toLocaleDateString("nb-NO", { day: "numeric", month: "short", year: "numeric" });

function periode(a: Avtale) {
  if (a.valid_from && a.valid_to) return `${dato(a.valid_from)} – ${dato(a.valid_to)}`;
  if (a.valid_from) return `Fra ${dato(a.valid_from)}`;
  if (a.valid_to) return `Til ${dato(a.valid_to)}`;
  return "Gjelder til den endres";
}

/** Avtalen som startet sist, til utgangspunkt for neste. */
const sisteAvtale = (avtaler: Avtale[]) =>
  avtaler.reduce<Avtale | undefined>((siste, a) => (!siste || (a.valid_from ?? "") >= (siste.valid_from ?? "") ? a : siste), undefined);

function Opplysninger({ kunde }: { kunde: KundeT }) {
  // Kundenummeret trengs bare til fakturagrunnlaget, så uten Penger er det ikke noe å mase om.
  const { penger } = useApper();
  const rader: [string, ReactNode][] = [
    ["Type", kundeTyper.find((t) => t.verdi === kunde.kind)?.navn],
    ["Kundenr.", kunde.customer_number ?? (penger && <span className="text-warn">Mangler</span>)],
    ["Person", kunde.contact_name],
    ["Telefon", kunde.phone && <Telefon nr={kunde.phone} />],
    ["E-post", kunde.email && <a className="text-link hover:underline" href={`mailto:${kunde.email}`}>{kunde.email}</a>],
    ["Adresse", kunde.address],
  ];
  return (
    <section className="rounded-card bg-surface p-5">
      {/* Like høy som toppen på kortene ved siden av, som har en knapp. */}
      <h2 className="mb-2 flex min-h-12 items-center text-lg font-semibold">Kontakt</h2>
      {kunde.archived && <p className="mb-2 rounded-control bg-warn-bg px-3 py-2 text-sm text-warn">Kunden er arkivert.</p>}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
        {rader
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <Fragment key={k}>
              <dt className="text-muted">{k}</dt>
              <dd className="min-w-0 break-words">{v}</dd>
            </Fragment>
          ))}
      </dl>
      {kunde.note && <p className="mt-3 text-sm whitespace-pre-line text-muted">{kunde.note}</p>}
      <Varsel kunde={kunde} />
      <div className="mt-4">
        <Historikk entity="customer" id={kunde.id} />
      </div>
    </section>
  );
}

/** Melding til kunden (push og e-post) når stedene er ferdige. Bare med sesongdrift. */
function Varsel({ kunde }: { kunde: KundeT }) {
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const queryClient = useQueryClient();
  const lagre = useMutation({
    meta: { melding: (pa) => (pa ? "Kunden får melding når stedet er ferdig" : "Meldingen er slått av") },
    mutationFn: (pa: boolean) =>
      lagreKunde(kunde.id, {
        name: kunde.name,
        kind: kunde.kind,
        customer_number: kunde.customer_number,
        contact_name: kunde.contact_name,
        email: kunde.email,
        phone: kunde.phone,
        address: kunde.address,
        note: kunde.note,
        archived: kunde.archived,
        notify_visits: pa,
      }),
    onSuccess: (lagret) => leggIListe(queryClient, "kunder", lagret),
  });
  const rapport = useMutation({
    mutationFn: async () => {
      const { data, response } = await api.GET("/api/kunder/{id}/broyterapport", { params: { path: { id: kunde.id } }, parseAs: "blob" });
      if (!response.ok || !data) throw new Error(`Kunne ikke lage rapporten (${response.status})`);
      lagreFil(data as Blob, `broyterapport-${kunde.name.replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase()}.pdf`);
    },
  });
  const sesong = !!org.data?.modules.some((m) => m.module === "sesongdrift" && m.enabled);
  const bedriften = useQuery({ ...kundemeldingQuery, enabled: sesong });
  if (!sesong) return null;
  const pa = lagre.isPending ? !!lagre.variables : kunde.notify_visits;
  return (
    <>
    <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-3">
      <div className="min-w-0">
        <div className="font-semibold">Melding når stedet er ferdig</div>
        <div className="text-sm text-muted">
          {bedriften.data && !bedriften.data.enabled ? (
            <>
              Av for hele bedriften.{" "}
              <Link to="/innstillinger/bedrift" hash="kundemelding" className="text-link underline">
                Se meldingen og slå på
              </Link>
            </>
          ) : (
            `Til kundens brukere${kunde.email ? ` og ${kunde.email}` : ". Legg inn e-post, så går den dit også"}.`
          )}
        </div>
        <ErrorText>{lagre.error?.message}</ErrorText>
      </div>
      {bedriften.data?.enabled && (
        <Switch checked={pa} onChange={(v) => lagre.mutate(v)} label="Melding når stedet er ferdig" disabled={lagre.isPending} />
      )}
    </div>
    <div className="mt-3">
      <SecondaryButton onClick={() => rapport.mutate()} disabled={rapport.isPending}>
        <Ikon navn="dokument" />
        {rapport.isPending ? "Lager rapporten …" : "Brøyterapport for sesongen (PDF)"}
      </SecondaryButton>
      <ErrorText>{rapport.error?.message}</ErrorText>
    </div>
    </>
  );
}
