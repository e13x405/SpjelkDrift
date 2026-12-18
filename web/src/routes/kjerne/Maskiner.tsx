// Maskiner og kjøretøy: teller (timer/km), service og EU-kontroll. Sjåførene leser av i appen,
// driftsleder ser her hva som snart må på service eller kontroll.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Ikon } from "../../ikoner";
import { bekreft } from "../../lib/bekreft";
import { brukereQuery, brukerValg, dato } from "../../lib/kjerne";
import { enhet, forService, fjernMaskin, lagreMaskin, lesAv, maskinerQuery, maskinLoggQuery, visTeller, type Frist, type Maskin, type Teller } from "../../lib/maskiner";
import { useRullTilValgt } from "../../lib/rull";
import { useSnarvei } from "../../lib/snarvei";
import { Badge, Empty, ErrorText, Field, Laster, PageHeader, PrimaryButton, SecondaryButton, TextArea, TextButton, Tom } from "../../ui";
import { passer, Valgknapper, Velger } from "../../Velger";

const fristTone = (f: Frist) => (f === "forfalt" ? "crit" : f === "snart" ? "warn" : "neutral");
const rang: Record<Frist, number> = { forfalt: 0, snart: 1, ok: 2 };
const verst = (m: Maskin) => Math.min(rang[m.service_status], rang[m.eu_status]);

function serviceTekst(m: Maskin): string | null {
  if (m.service_remaining != null && m.service_interval) {
    const e = enhet(m.meter_unit);
    return m.service_remaining < 0 ? `Service ${Math.round(-m.service_remaining)} ${e} over` : `Service om ${Math.round(m.service_remaining)} ${e}`;
  }
  if (m.next_service_on) return `Service ${dato(m.next_service_on)}`;
  return null;
}

export function Maskiner() {
  const [sok, setSok] = useState("");
  const { id: valgtId } = useSearch({ strict: false }) as { id?: string };
  const navigate = useNavigate();
  const [valgt, settValgt] = useState<string | "ny" | null>(valgtId ?? null);
  const detaljRef = useRullTilValgt<HTMLDivElement>(valgt);
  useEffect(() => {
    if (valgtId) settValgt(valgtId);
  }, [valgtId]);
  const setValgt = (v: string | "ny" | null) => {
    settValgt(v);
    if (valgtId && v !== valgtId) navigate({ to: ".", search: {}, replace: true });
  };
  useSnarvei("n", () => setValgt("ny"));
  useSnarvei("escape", () => setValgt(null));
  const maskiner = useQuery(maskinerQuery);
  const synlige = useMemo(
    () =>
      (maskiner.data ?? [])
        .filter((m) => passer({ id: m.id, navn: m.name, detalj: `${m.category ?? ""} ${m.reg_number ?? ""} ${m.driver_name ?? ""}` }, sok))
        .sort((a, b) => verst(a) - verst(b) || a.name.localeCompare(b.name, "nb")),
    [maskiner.data, sok],
  );
  const valgtMaskin = maskiner.data?.find((m) => m.id === valgt);
  const ingen = maskiner.isSuccess && maskiner.data.length === 0;

  return (
    <div className="space-y-5">
      <PageHeader title="Maskiner">
        {!(ingen && valgt !== "ny") && (
          <PrimaryButton className="sm:w-auto" onClick={() => setValgt("ny")}>
            <span className="inline-flex items-center gap-2">
              <Ikon navn="pluss" />
              Ny maskin
            </span>
          </PrimaryButton>
        )}
      </PageHeader>
      <p className="max-w-3xl text-muted">Traktorer, hjullastere og biler med teller, service og EU-kontroll. Sjåførene leser av telleren i appen.</p>
      <div className="max-w-xl">
        <Field label="Søk" value={sok} onChange={(e) => setSok(e.target.value)} placeholder="Navn, type, reg.nr. eller sjåfør" />
      </div>
      <div className="flex flex-wrap items-start gap-5">
        <div className="min-w-0 flex-[1_1_380px]">
          <ErrorText>{maskiner.error?.message}</ErrorText>
          {maskiner.isPending ? (
            <Laster />
          ) : synlige.length === 0 && maskiner.isSuccess ? (
            ingen ? (
              <Tom
                ikon="verktoy"
                tittel="Legg inn den første maskinen"
                handling={<PrimaryButton className="sm:w-auto" onClick={() => setValgt("ny")}>Ny maskin</PrimaryButton>}
              >
                Traktorer, lastere og biler. Sjåføren leser av telleren i appen, og du får varsel før service og EU-kontroll forfaller.
              </Tom>
            ) : (
              <Empty>Ingen maskiner passer søket.</Empty>
            )
          ) : (
            <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
              {synlige.map((m) => {
                const service = serviceTekst(m);
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => setValgt(m.id)}
                      className={"flex min-h-12 w-full items-start gap-3 px-4 py-3 text-left hover:bg-raised " + (valgt === m.id ? "bg-raised" : "")}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold">
                          {m.name}
                          {m.reg_number && <span className="font-normal text-muted"> · {m.reg_number}</span>}
                        </div>
                        <div className="tall truncate text-sm text-muted">
                          {[m.category, m.meter_unit ? visTeller(m.meter_value, m.meter_unit) : null, m.driver_name].filter(Boolean).join(" · ")}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        {service && <Badge tone={fristTone(m.service_status)}>{service}</Badge>}
                        {m.eu_control_due && <Badge tone={fristTone(m.eu_status)}>EU-kontroll {dato(m.eu_control_due)}</Badge>}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {valgt && (
          <div ref={detaljRef} className="min-w-0 flex-[1_1_380px] rounded-card bg-surface p-5 lg:max-w-xl">
            {valgt === "ny" ? (
              <MaskinSkjema ferdig={(id) => setValgt(id)} lukk={() => setValgt(null)} />
            ) : valgtMaskin ? (
              <MaskinDetalj key={valgtMaskin.id} m={valgtMaskin} lukk={() => setValgt(null)} />
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

function Lukk({ lukk }: { lukk: () => void }) {
  return (
    <button type="button" aria-label="Lukk" onClick={lukk} className="grid size-12 shrink-0 place-items-center rounded-control text-muted hover:bg-raised">
      <Ikon navn="fjern" />
    </button>
  );
}

function MaskinDetalj({ m, lukk }: { m: Maskin; lukk: () => void }) {
  const [endrer, setEndrer] = useState(false);
  if (endrer) return <MaskinSkjema m={m} ferdig={() => setEndrer(false)} lukk={() => setEndrer(false)} />;
  const service = serviceTekst(m);
  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-xl font-semibold">{m.name}</h2>
          <p className="text-sm text-muted">{[m.category, m.reg_number, m.model_year && `Årsmodell ${m.model_year}`].filter(Boolean).join(" · ") || "Ingen detaljer"}</p>
        </div>
        <Lukk lukk={lukk} />
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        {m.meter_unit && (
          <div>
            <dt className="text-muted">Teller</dt>
            <dd className="tall font-semibold">{visTeller(m.meter_value, m.meter_unit)}</dd>
            {m.meter_read_at && <dd className="text-muted">lest {dato(m.meter_read_at)}</dd>}
          </div>
        )}
        <div>
          <dt className="text-muted">Service</dt>
          <dd>{service ? <Badge tone={fristTone(m.service_status)}>{service}</Badge> : <span className="text-muted">Ikke satt opp</span>}</dd>
          {m.last_service_on && <dd className="text-muted">sist {dato(m.last_service_on)}</dd>}
        </div>
        <div>
          <dt className="text-muted">EU-kontroll</dt>
          <dd>{m.eu_control_due ? <Badge tone={fristTone(m.eu_status)}>{dato(m.eu_control_due)}</Badge> : <span className="text-muted">Ikke satt</span>}</dd>
        </div>
        <div>
          <dt className="text-muted">Fast sjåfør</dt>
          <dd>{m.driver_name ?? <span className="text-muted">Ingen</span>}</dd>
        </div>
      </dl>
      {m.notes && <p className="whitespace-pre-wrap rounded-control bg-raised p-3 text-sm">{m.notes}</p>}
      <div className="flex flex-wrap gap-2">
        <SecondaryButton onClick={() => setEndrer(true)}>Endre</SecondaryButton>
      </div>
      {m.meter_unit && <Avlesning m={m} />}
      <Service m={m} />
      <Logg m={m} />
      <Fjern m={m} lukk={lukk} />
    </div>
  );
}

function Avlesning({ m }: { m: Maskin }) {
  const qc = useQueryClient();
  const [verdi, setVerdi] = useState("");
  const les = useMutation({
    meta: { melding: "Telleren er lest av" },
    mutationFn: () => lesAv(m.id, Number(verdi.replace(",", "."))),
    onSuccess: () => {
      setVerdi("");
      void qc.invalidateQueries({ queryKey: ["maskiner"] });
    },
  });
  const tall = Number(verdi.replace(",", "."));
  return (
    <form
      className="space-y-2 rounded-control border border-line p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (verdi && Number.isFinite(tall)) les.mutate();
      }}
    >
      <div className="font-semibold">Les av telleren</div>
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <Field label={`Teller nå (${m.meter_unit === "km" ? "km" : "timer"})`} inputMode="decimal" value={verdi} onChange={(e) => setVerdi(e.target.value)} placeholder={m.meter_value != null ? String(m.meter_value) : ""} />
        </div>
        <SecondaryButton type="submit" className="h-12" disabled={!verdi || !Number.isFinite(tall) || les.isPending}>
          Lagre
        </SecondaryButton>
      </div>
      <ErrorText>{les.error?.message}</ErrorText>
    </form>
  );
}

function Service({ m }: { m: Maskin }) {
  const qc = useQueryClient();
  const [apen, setApen] = useState(false);
  const [dag, setDag] = useState(() => new Date().toLocaleDateString("sv-SE"));
  const [teller, setTeller] = useState(m.meter_value != null ? String(m.meter_value) : "");
  const [notat, setNotat] = useState("");
  const [neste, setNeste] = useState("");
  const lagre = useMutation({
    meta: { melding: "Service er ført" },
    mutationFn: () =>
      forService(m.id, {
        on: dag || null,
        meter_value: m.meter_unit && teller ? Number(teller.replace(",", ".")) : null,
        note: notat.trim() || null,
        next_service_on: neste || null,
      }),
    onSuccess: () => {
      setApen(false);
      setNotat("");
      void qc.invalidateQueries({ queryKey: ["maskiner"] });
    },
  });
  if (!apen)
    return (
      <SecondaryButton onClick={() => setApen(true)}>
        <Ikon navn="verktoy" />
        Før utført service
      </SecondaryButton>
    );
  return (
    <form
      className="space-y-3 rounded-control border border-line p-3"
      onSubmit={(e) => {
        e.preventDefault();
        lagre.mutate();
      }}
    >
      <div className="font-semibold">Utført service</div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Dato" type="date" value={dag} onChange={(e) => setDag(e.target.value)} required />
        {m.meter_unit && <Field label={`Teller (${m.meter_unit === "km" ? "km" : "timer"})`} inputMode="decimal" value={teller} onChange={(e) => setTeller(e.target.value)} />}
      </div>
      <TextArea label="Hva ble gjort (valgfritt)" rows={2} value={notat} onChange={(e) => setNotat(e.target.value)} />
      <Field label="Neste service (dato, valgfritt)" type="date" value={neste} onChange={(e) => setNeste(e.target.value)} />
      <ErrorText>{lagre.error?.message}</ErrorText>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" className="sm:w-auto" disabled={!dag || lagre.isPending}>
          Lagre service
        </PrimaryButton>
        <SecondaryButton className="h-14" onClick={() => setApen(false)}>
          Avbryt
        </SecondaryButton>
      </div>
    </form>
  );
}

function Logg({ m }: { m: Maskin }) {
  const logg = useQuery(maskinLoggQuery(m.id));
  const linjer = logg.data ?? [];
  if (logg.isSuccess && linjer.length === 0) return null;
  return (
    <div className="space-y-2">
      <div className="text-sm text-muted">Historikk</div>
      {logg.isPending ? (
        <Laster rader={2} ramme={false} />
      ) : (
        <ul className="divide-y divide-line rounded-control border border-line text-sm">
          {linjer.slice(0, 20).map((l) => (
            <li key={l.id} className="flex items-start justify-between gap-3 px-3 py-2">
              <div className="min-w-0">
                <span className="font-semibold">{l.kind === "service" ? "Service" : "Avlesning"}</span>
                {l.meter_value != null && <span className="tall"> · {visTeller(l.meter_value, m.meter_unit)}</span>}
                {l.note && <div className="whitespace-pre-wrap text-muted">{l.note}</div>}
              </div>
              <div className="shrink-0 text-right text-muted">
                {dato(l.happened_at)}
                {l.created_by_name && <div>{l.created_by_name}</div>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Fjern({ m, lukk }: { m: Maskin; lukk: () => void }) {
  const qc = useQueryClient();
  const fjern = useMutation({
    meta: { melding: "Maskinen er fjernet" },
    mutationFn: () => fjernMaskin(m.id),
    onSuccess: () => {
      lukk();
      void qc.invalidateQueries({ queryKey: ["maskiner"] });
    },
  });
  return (
    <div>
      <TextButton
        disabled={fjern.isPending}
        onClick={async () => {
          if (await bekreft({ tekst: `Fjerne ${m.name}?`, detalj: "For maskiner som er solgt eller vraket. Historikken tas vare på.", ja: "Fjern", farlig: true })) fjern.mutate();
        }}
      >
        <Ikon navn="slett" />
        Fjern maskinen
      </TextButton>
      <ErrorText>{fjern.error?.message}</ErrorText>
    </div>
  );
}

const tellerValg: { verdi: Teller | "ingen"; navn: string }[] = [
  { verdi: "timer", navn: "Timer" },
  { verdi: "km", navn: "Km" },
  { verdi: "ingen", navn: "Ingen teller" },
];

const tallEllerNull = (s: string) => (s.trim() === "" ? null : Number(s.replace(",", ".")));

function MaskinSkjema({ m, ferdig, lukk }: { m?: Maskin; ferdig: (id: string) => void; lukk: () => void }) {
  const qc = useQueryClient();
  const brukere = useQuery(brukereQuery);
  const personvalg = useMemo(() => brukerValg(brukere.data), [brukere.data]);
  const maskiner = useQuery(maskinerQuery);
  const kategorier = useMemo(() => [...new Set((maskiner.data ?? []).map((x) => x.category).filter((k): k is string => !!k))].sort(), [maskiner.data]);
  const [navn, setNavn] = useState(m?.name ?? "");
  const [kategori, setKategori] = useState(m?.category ?? "");
  const [reg, setReg] = useState(m?.reg_number ?? "");
  const [ar, setAr] = useState(m?.model_year ? String(m.model_year) : "");
  const [tellerType, setTellerType] = useState<Teller | "ingen">(m ? (m.meter_unit ?? "ingen") : "timer");
  const [teller, setTeller] = useState(m?.meter_value != null ? String(m.meter_value) : "");
  const [intervall, setIntervall] = useState(m?.service_interval ? String(m.service_interval) : "");
  const [sisteTeller, setSisteTeller] = useState(m?.last_service_meter != null ? String(m.last_service_meter) : "");
  const [sisteDato, setSisteDato] = useState(m?.last_service_on ?? "");
  const [nesteDato, setNesteDato] = useState(m?.next_service_on ?? "");
  const [eu, setEu] = useState(m?.eu_control_due ?? "");
  const [sjafor, setSjafor] = useState(m?.driver_id ?? "");
  const [notat, setNotat] = useState(m?.notes ?? "");
  const harTeller = tellerType !== "ingen";
  const e = tellerType === "km" ? "km" : "timer";

  const lagre = useMutation({
    meta: { melding: m ? "Maskinen er lagret" : "Maskinen er lagt til" },
    mutationFn: () =>
      lagreMaskin(m?.id ?? null, {
        name: navn.trim(),
        category: kategori.trim() || null,
        reg_number: reg.trim() || null,
        model_year: ar ? Number(ar) : null,
        meter_unit: harTeller ? tellerType : null,
        meter_value: harTeller ? tallEllerNull(teller) : null,
        service_interval: harTeller && intervall ? Number(intervall) : null,
        last_service_meter: harTeller ? tallEllerNull(sisteTeller) : null,
        last_service_on: sisteDato || null,
        next_service_on: nesteDato || null,
        eu_control_due: eu || null,
        driver_id: sjafor || null,
        notes: notat.trim() || null,
      }),
    onSuccess: (lagret) => {
      void qc.invalidateQueries({ queryKey: ["maskiner"] });
      ferdig(lagret.id);
    },
  });

  function send(ev: FormEvent) {
    ev.preventDefault();
    if (navn.trim()) lagre.mutate();
  }

  return (
    <form onSubmit={send} className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-xl font-semibold">{m ? `Endre ${m.name}` : "Ny maskin"}</h2>
        <Lukk lukk={lukk} />
      </div>
      <Field label="Navn" value={navn} onChange={(ev) => setNavn(ev.target.value)} placeholder="F.eks. Traktor JD 6R" required autoFocus />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Type" list="maskin-kategorier" value={kategori} onChange={(ev) => setKategori(ev.target.value)} placeholder="Traktor, bil …" />
        <datalist id="maskin-kategorier">
          {kategorier.map((k) => (
            <option key={k} value={k} />
          ))}
        </datalist>
        <Field label="Reg.nr." value={reg} onChange={(ev) => setReg(ev.target.value.toUpperCase())} />
        <Field label="Årsmodell" inputMode="numeric" value={ar} onChange={(ev) => setAr(ev.target.value.replace(/\D/g, "").slice(0, 4))} />
      </div>
      <Valgknapper etikett="Teller" valg={tellerValg} verdi={tellerType} onVelg={setTellerType} />
      {harTeller && (
        <div className="grid grid-cols-2 gap-3">
          <Field label={`Teller nå (${e})`} inputMode="decimal" value={teller} onChange={(ev) => setTeller(ev.target.value)} />
          <Field label={`Service hver (${e})`} inputMode="numeric" value={intervall} onChange={(ev) => setIntervall(ev.target.value.replace(/\D/g, ""))} placeholder={tellerType === "km" ? "15000" : "500"} />
          <Field label={`Teller ved siste service`} inputMode="decimal" value={sisteTeller} onChange={(ev) => setSisteTeller(ev.target.value)} />
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Siste service" type="date" value={sisteDato} onChange={(ev) => setSisteDato(ev.target.value)} />
        <Field label="Neste service (dato)" type="date" value={nesteDato} onChange={(ev) => setNesteDato(ev.target.value)} />
        <Field label="EU-kontroll innen" type="date" value={eu} onChange={(ev) => setEu(ev.target.value)} />
      </div>
      <Velger etikett="Fast sjåfør" husk="person" tomValg="Ingen fast sjåfør" plassholder="Søk person" valg={personvalg} verdi={sjafor} onVelg={setSjafor} />
      <TextArea label="Notat" rows={2} value={notat} onChange={(ev) => setNotat(ev.target.value)} placeholder="Dekk, utstyr, hvor nøkkelen ligger …" />
      <ErrorText>{lagre.error?.message}</ErrorText>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" className="sm:w-auto" disabled={!navn.trim() || lagre.isPending}>
          {m ? "Lagre" : "Legg til maskin"}
        </PrimaryButton>
        <SecondaryButton className="h-14" onClick={lukk}>
          Avbryt
        </SecondaryButton>
      </div>
    </form>
  );
}
