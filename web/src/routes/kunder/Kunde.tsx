// Én kunde: kontaktinfo, kundens steder og prisavtaler.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Fragment, useState, type FormEvent, type ReactNode } from "react";
import { Ikon } from "../../ikoner";
import { useApper } from "../../lib/apper";
import { avtalerQuery, kunderQuery, lagreKunde, leggIListe, stederQuery } from "../../lib/drift";
import { linjeTekst, stedTypeNavn } from "../../lib/tekst";
import type { Avtale, Kunde as KundeT } from "../../lib/typer";
import { kundeRoute } from "../../router";
import { Badge, Card, Empty, ErrorText, Field, PageHeader, PrimaryButton, SecondaryButton, Switch, TextArea, TextButton } from "../../ui";
import { orgQuery } from "../../lib/queries";
import { api } from "../../lib/api";
import { lagreFil } from "../../lib/kjerne";
import { appRoute } from "../../router";
import { Historikk } from "../Historikk";
import { invitasjonerQuery, medlemmerQuery } from "../../lib/brukere";
import { Inviter } from "../Brukere";
import { Valgknapper } from "../../Velger";
import { AvtaleDokumenter } from "./AvtaleDokumenter";
import { AvtaleEditor } from "./AvtaleEditor";
import { kundeTyper } from "./felles";

export function Kunde() {
  const { id } = kundeRoute.useParams();
  const kunder = useQuery(kunderQuery);
  const ny = id === "ny";
  const kunde = ny ? null : kunder.data?.find((k) => k.id === id);
  if (!ny && !kunde) {
    return kunder.isPending ? null : <ErrorText>{kunder.error?.message ?? "Fant ikke kunden."}</ErrorText>;
  }
  return <KundeSide key={id} kunde={kunde ?? null} />;
}

function KundeSide({ kunde }: { kunde: KundeT | null }) {
  const navigate = useNavigate();
  const { penger } = useApper();
  const queryClient = useQueryClient();
  const steder = useQuery(stederQuery);
  const avtaler = useQuery(avtalerQuery);
  const [redigerer, setRedigerer] = useState<Avtale | "ny" | null>(null);
  const [type, setType] = useState<KundeT["kind"]>(kunde?.kind ?? "privat");
  // Kjente kunder vises som et kort sammendrag; skjemaet åpnes med «Endre».
  const [endrer, setEndrer] = useState(!kunde);

  const lagre = useMutation({
    meta: { melding: "Kunden er lagret" },
    mutationFn: (body: Parameters<typeof lagreKunde>[1]) => lagreKunde(kunde?.id ?? null, body),
    onSuccess: (lagret) => {
      leggIListe(queryClient, "kunder", lagret);
      if (!kunde) navigate({ to: "/kunder/$id", params: { id: lagret.id } });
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
      email: tekst("email"),
      phone: tekst("phone"),
      address: tekst("address"),
      note: tekst("note"),
      archived: kunde?.archived ?? false,
    });
  }

  const kundensSteder = kunde ? (steder.data ?? []).filter((s) => s.customer_id === kunde.id && !s.archived) : [];
  const kundensAvtaler = kunde ? (avtaler.data ?? []).filter((a) => a.customer_id === kunde.id && !a.archived) : [];

  return (
    <div className="space-y-5">
      <PageHeader over="Kunder og avtaler" title={kunde?.name ?? "Ny kunde"} />
      <div className="flex flex-wrap items-start gap-5">
        {kunde && !endrer ? (
          <Opplysninger kunde={kunde} endre={() => setEndrer(true)} />
        ) : (
        <form onSubmit={onSubmit} className="min-w-0 flex-[1_1_320px] space-y-4 rounded-card bg-surface p-5 lg:max-w-md">
          <Field label="Navn" name="name" defaultValue={kunde?.name} required autoFocus={!kunde} />
          <Valgknapper etikett="Type" valg={kundeTyper} verdi={type} onVelg={setType} />
          <Field label="Kundenummer i regnskapet" name="customer_number" defaultValue={kunde?.customer_number ?? ""} />
          <Field label="E-post" name="email" type="email" defaultValue={kunde?.email ?? ""} />
          <Field label="Telefon" name="phone" type="tel" defaultValue={kunde?.phone ?? ""} />
          <Field label="Fakturaadresse" name="address" defaultValue={kunde?.address ?? ""} />
          <TextArea label="Notat" name="note" defaultValue={kunde?.note ?? ""} />
          <ErrorText>{lagre.error?.message}</ErrorText>
          <PrimaryButton type="submit" disabled={lagre.isPending}>
            {kunde ? "Lagre kunde" : "Opprett kunde"}
          </PrimaryButton>
          {kunde && (
            <SecondaryButton
              className="w-full"
              disabled={lagre.isPending}
              onClick={() =>
                lagre.mutate({
                  name: kunde.name,
                  kind: kunde.kind,
                  customer_number: kunde.customer_number,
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
          {kunde && (
            <SecondaryButton className="w-full" onClick={() => setEndrer(false)}>
              Avbryt
            </SecondaryButton>
          )}
        </form>
        )}

        {kunde && (
          <div className="min-w-0 flex-[2_1_420px] space-y-5">
            <Card>
              <div className="mb-2 flex items-center justify-between gap-3">
                <h2 className="text-lg font-semibold">Prisavtaler</h2>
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

            <KundeTilgang kunde={kunde} />

            <Card>
              <div className="mb-2 flex items-center justify-between gap-3">
                <h2 className="text-lg font-semibold">Steder</h2>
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
              {kundensSteder.length === 0 ? (
                <Empty>Ingen steder koblet til kunden ennå.</Empty>
              ) : (
                <ul className="divide-y divide-line">
                  {kundensSteder.map((s) => (
                    <li key={s.id}>
                      <Link to="/steder/$id" params={{ id: s.id }} className="flex min-h-12 items-center justify-between gap-3 py-2 hover:underline">
                        <span className="font-semibold">{s.name}</span>
                        <span className="text-sm text-muted">{stedTypeNavn(s.kind)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        )}
      </div>
    </div>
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
      <div className="mb-2 flex items-center justify-between gap-3">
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

function Opplysninger({ kunde, endre }: { kunde: KundeT; endre: () => void }) {
  // Kundenummeret trengs bare til fakturagrunnlaget, så uten Penger er det ikke noe å mase om.
  const { penger } = useApper();
  const rader: [string, ReactNode][] = [
    ["Type", kundeTyper.find((t) => t.verdi === kunde.kind)?.navn],
    ["Kundenr.", kunde.customer_number ?? (penger && <span className="text-warn">Mangler</span>)],
    ["E-post", kunde.email && <a className="text-link hover:underline" href={`mailto:${kunde.email}`}>{kunde.email}</a>],
    ["Telefon", kunde.phone && <a className="text-link hover:underline" href={`tel:${kunde.phone.replace(/\s/g, "")}`}>{kunde.phone}</a>],
    ["Adresse", kunde.address],
  ];
  return (
    <section className="min-w-0 flex-[1_1_320px] rounded-card bg-surface p-5 lg:max-w-md">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Opplysninger</h2>
        <TextButton onClick={endre}>Endre</TextButton>
      </div>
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

/** Varsel til kunden (push og e-post) når føreren har vært innom stedene. Bare med sesongdrift. */
function Varsel({ kunde }: { kunde: KundeT }) {
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const queryClient = useQueryClient();
  const lagre = useMutation({
    meta: { melding: (pa) => (pa ? "Kunden får beskjed når det er brøytet" : "Varselet er slått av") },
    mutationFn: (pa: boolean) =>
      lagreKunde(kunde.id, {
        name: kunde.name,
        kind: kunde.kind,
        customer_number: kunde.customer_number,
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
  if (!org.data?.modules.some((m) => m.module === "sesongdrift" && m.enabled)) return null;
  const pa = lagre.isPending ? !!lagre.variables : kunde.notify_visits;
  return (
    <>
    <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-3">
      <div className="min-w-0">
        <div className="font-semibold">Varsle når det er brøytet</div>
        <div className="text-sm text-muted">
          Push til kundens brukere og e-post{kunde.email ? ` til ${kunde.email}` : ""} når føreren har vært innom stedene.
        </div>
        <ErrorText>{lagre.error?.message}</ErrorText>
      </div>
      <Switch checked={pa} onChange={(v) => lagre.mutate(v)} label="Varsle når det er brøytet" disabled={lagre.isPending} />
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
