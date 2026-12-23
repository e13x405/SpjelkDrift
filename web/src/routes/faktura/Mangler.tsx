// Det som mangler før summen til en kunde er riktig. Hver rad er et spørsmål lederen svarer på der den står.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState, type FormEvent, type ReactNode } from "react";
import { settKunde, settPris, settStartdato, settTid, tilOre, visDager, type Mangel, type NyPris } from "../../lib/afakturere";
import { avklarStopp, kunderQuery, stederQuery } from "../../lib/drift";
import { aktivitetNavn, klokke, visMinutter } from "../../lib/tekst";
import { ErrorText, SecondaryButton, TextButton } from "../../ui";
import { Segmenter, Velger } from "../../Velger";
import { sjekkTekst } from "../oversikt/Turlogg";

/** «tir. 22. des. 04.12» */
export const naar = (iso: string) => `${new Date(iso).toLocaleDateString("nb-NO", { weekday: "short", day: "numeric", month: "short" })} ${klokke(iso)}`;

const turer = (n: number) => `${n} ${n === 1 ? "tur" : "turer"}`;

/** Svarene endrer summene, avtalene og turloggen. */
function useSvar<T>(melding: string, mutationFn: (v: T) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    meta: { melding },
    mutationFn,
    // Raden står til de nye summene er her, så den ikke kan besvares to ganger.
    onSuccess: () => Promise.all(["a-fakturere", "fakturagrunnlag", "avtaler", "steder", "turlogg", "tur"].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  });
}

function Sporsmal({ tittel, under, feil, children }: { tittel: ReactNode; under?: ReactNode; feil?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3 px-4 py-3 sm:px-6">
      <div className="min-w-0 flex-[1_1_15rem]">
        <div className="font-medium">{tittel}</div>
        {under && <div className="text-sm text-muted">{under}</div>}
      </div>
      <div className="flex max-w-full flex-wrap items-center gap-2">{children}</div>
      {feil && (
        <div className="w-full">
          <ErrorText>{feil}</ErrorText>
        </div>
      )}
    </div>
  );
}

const VIS = 4;

export function MangelRader({ mangler }: { mangler: Mangel[] }) {
  const [alle, setAlle] = useState(false);
  const tider = mangler.filter((m) => m.kind === "mangler_tid");
  const resten = mangler.filter((m) => m.kind !== "mangler_tid");
  const vist = alle || resten.length <= VIS + 1 ? resten : resten.slice(0, VIS);
  return (
    <div className="pb-2">
      {vist.map((m, i) => (
        <MangelRad key={`${m.kind}${m.trip_id ?? m.agreement_id}${m.site_id}${m.activity}${i}`} m={m} />
      ))}
      {vist.length < resten.length && (
        <TextButton className="mx-1 sm:mx-3" onClick={() => setAlle(true)}>
          Vis {resten.length - vist.length} til
        </TextButton>
      )}
      {tider.length === 1 && <TidRad m={tider[0]} />}
      {tider.length > 1 && <FlereTider tider={tider} />}
    </div>
  );
}

function MangelRad({ m }: { m: Mangel }) {
  if (m.kind === "mangler_pris") return <PrisRad m={m} />;
  if (m.kind === "bor_sjekkes") return <SjekkRad m={m} />;
  if (m.kind === "mangler_startdato") return <StartdatoRad m={m} />;
  return (
    <Sporsmal tittel={m.text}>
      <Link to="/kunder/$id" params={{ id: m.customer_id! }} className="inline-flex min-h-12 items-center font-medium text-link hover:underline">
        Se avtalen
      </Link>
    </Sporsmal>
  );
}

const feltKlasse = "tall h-12 rounded-control border border-line bg-bg px-3 text-text outline-none focus:border-text";

function PrisRad({ m }: { m: Mangel }) {
  const [kind, setKind] = useState<NyPris["kind"]>("per_tur");
  const [kroner, setKroner] = useState("");
  const ore = tilOre(kroner);
  const lagre = useSvar("Prisen er lagret i avtalen", (amount_ore: number) => settPris({ site_id: m.site_id!, kind, amount_ore, activity: m.activity, from: m.from! }));
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (ore) lagre.mutate(ore);
  }
  const hva = m.activity ? aktivitetNavn[m.activity].toLowerCase() : null;
  return (
    <Sporsmal
      tittel={`${m.site_name} mangler pris${hva ? ` for ${hva}` : ""}`}
      under={`${m.visits > 0 ? turer(m.visits) : visMinutter(m.minutes ?? 0)} uten pris. ${kind === "fastpris" ? "Fastprisen dekker alt på stedet" : "Prisen gjelder"} fra ${visDager(m.from!, m.from!)}${kind === "fastpris" ? ", og tas med én gang når avtalen starter" : ""}.`}
      feil={lagre.error?.message}
    >
      <form onSubmit={onSubmit} className="flex max-w-full flex-wrap items-center gap-2">
        <Segmenter
          etikett="Hvordan kunden betaler"
          valg={[
            { verdi: "per_tur", navn: "Per tur" },
            { verdi: "per_time", navn: "Per time" },
            { verdi: "fastpris", navn: "Fastpris" },
          ]}
          verdi={kind}
          onVelg={setKind}
        />
        <label className="flex items-center gap-2">
          <span className="sr-only">Pris for {m.site_name} eks. mva</span>
          <input inputMode="decimal" value={kroner} onChange={(e) => setKroner(e.target.value)} placeholder="Pris" className={feltKlasse + " w-24 text-right placeholder:text-muted"} />
          <span className="text-sm text-muted">kr eks. mva</span>
        </label>
        <SecondaryButton type="submit" disabled={!ore || lagre.isPending}>
          Lagre
        </SecondaryButton>
      </form>
    </Sporsmal>
  );
}

const seTuren = (m: Mangel) => (
  <Link to="/turlogg" search={{ id: m.trip_id! }} className="text-link hover:underline">
    {m.driver?.split(" ")[0]} {naar(m.at!)}, se turen
  </Link>
);

function SjekkRad({ m }: { m: Mangel }) {
  const svar = useSvar("Takk, det er lagret på turen", (done: boolean) => avklarStopp(m.trip_id!, m.site_id!, done));
  return (
    <Sporsmal
      tittel={`Ble ${m.site_name} kjørt?`}
      under={
        <>
          {m.check && sjekkTekst[m.check]} {seTuren(m)}
        </>
      }
      feil={svar.error?.message}
    >
      <SecondaryButton disabled={svar.isPending} onClick={() => svar.mutate(true)}>
        Ja, kjørt
      </SecondaryButton>
      <SecondaryButton disabled={svar.isPending} onClick={() => svar.mutate(false)}>
        Nei
      </SecondaryButton>
    </Sporsmal>
  );
}

/** Tiden kunden skal betale for på ett besøk. */
export function TidFelt({ trip_id, site_id, forslag, ferdig }: { trip_id: string; site_id: string; forslag: number | null; ferdig?: () => void }) {
  const [min, setMin] = useState(forslag == null ? "" : String(forslag));
  const lagre = useSvar("Tiden er lagret", (minutes: number) => settTid([{ trip_id, site_id, minutes }]));
  const n = Number(min);
  const gyldig = min.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= 1440;
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (gyldig) lagre.mutate(n, { onSuccess: ferdig });
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-2">
        <span className="sr-only">Minutter kunden skal betale for</span>
        <input inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value)} className={feltKlasse + " w-18 text-right"} />
        <span className="text-sm text-muted">min</span>
      </label>
      <SecondaryButton type="submit" disabled={!gyldig || lagre.isPending}>
        {ferdig ? "Lagre" : "Bruk tiden"}
      </SecondaryButton>
      <ErrorText>{lagre.error?.message}</ErrorText>
    </form>
  );
}

const tidKilde = (m: Mangel) => (m.minutes == null ? "GPS-en så ikke hvor lenge bilen sto der." : m.minutes_from_driver ? "Ført av sjåføren, ikke godkjent." : "Så lenge bilen var på stedet.");

function TidRad({ m, kortNavn = false }: { m: Mangel; kortNavn?: boolean }) {
  return (
    <Sporsmal
      tittel={kortNavn ? m.site_name : `Hvor lang tid tok ${m.site_name}?`}
      under={
        <>
          {!kortNavn && "Kunden betaler per time. "}
          {tidKilde(m)} {seTuren(m)}
        </>
      }
    >
      <TidFelt trip_id={m.trip_id!} site_id={m.site_id!} forslag={m.minutes ?? null} />
    </Sporsmal>
  );
}

function FlereTider({ tider }: { tider: Mangel[] }) {
  const [apen, setApen] = useState(false);
  const kjente = tider.filter((m) => m.minutes != null);
  const sum = kjente.reduce((s, m) => s + m.minutes!, 0);
  const bruk = useSvar("Tidene er lagret", () => settTid(kjente.map((m) => ({ trip_id: m.trip_id!, site_id: m.site_id!, minutes: m.minutes! }))));
  return (
    <>
      <Sporsmal
        tittel={`${tider.length} besøk mangler godkjent tid`}
        under={kjente.length > 0 ? `Kunden betaler per time. Vi foreslår ${visMinutter(sum)} til sammen${kjente.length < tider.length ? `, men ${tider.length - kjente.length} har ingen tid` : ""}.` : "Kunden betaler per time, men vi vet ikke hvor lang tid det tok."}
        feil={bruk.error?.message}
      >
        {kjente.length > 0 && (
          <SecondaryButton disabled={bruk.isPending} onClick={() => bruk.mutate(undefined)}>
            Bruk {visMinutter(sum)}
          </SecondaryButton>
        )}
        <TextButton aria-expanded={apen} onClick={() => setApen((v) => !v)}>
          {apen ? "Lukk" : "Se hver"}
        </TextButton>
      </Sporsmal>
      {apen && tider.map((m) => <TidRad key={m.trip_id! + m.site_id} m={m} kortNavn />)}
    </>
  );
}

function StartdatoRad({ m }: { m: Mangel }) {
  const qc = useQueryClient();
  const [dato, setDato] = useState("");
  const lagre = useSvar("Startdatoen er lagret i avtalen", (d: string) => settStartdato(qc, m.agreement_id!, d));
  return (
    <Sporsmal tittel={`Når startet «${m.agreement_name}»?`} under="Fastprisen faktureres når avtalen starter, og er ikke tatt med før datoen er på plass." feil={lagre.error?.message}>
      <input type="date" aria-label="Startdato" value={dato} onChange={(e) => setDato(e.target.value)} className={feltKlasse} />
      <SecondaryButton disabled={!dato || lagre.isPending} onClick={() => lagre.mutate(dato)}>
        Lagre
      </SecondaryButton>
    </Sporsmal>
  );
}

export function UtenKundeRad({ m }: { m: Mangel }) {
  const kunder = useQuery(kunderQuery);
  const steder = useQuery(stederQuery);
  const sted = steder.data?.find((s) => s.id === m.site_id);
  const koble = useSvar("Stedet er koblet til kunden", (id: string) => settKunde(sted!, id));
  const valg = (kunder.data ?? []).filter((k) => !k.archived).map((k) => ({ id: k.id, navn: k.name, detalj: k.address ?? undefined }));
  return (
    <li>
      <Sporsmal tittel={`Hvem betaler for ${m.site_name}?`} under={`${turer(m.visits)} på et sted uten kunde.`} feil={koble.error?.message}>
        {sted ? (
          <div className="w-60 max-w-full">
            <Velger etikett={`Kunden som betaler for ${m.site_name}`} skjulEtikett plassholder="Velg kunde" valg={valg} verdi="" onVelg={(id) => id && koble.mutate(id)} />
          </div>
        ) : (
          steder.isSuccess && <span className="text-sm text-muted">Stedet er arkivert</span>
        )}
      </Sporsmal>
    </li>
  );
}
