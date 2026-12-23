// «Å fakturere»: hva hver kunde skal betale etter snøfallet. Kunder der noe mangler står øverst, og det som mangler
// (pris, tid, om det ble kjørt) svarer lederen på rett i raden. Hver sum kan åpnes til avtalen og turene bak.
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { Ikon } from "../../ikoner";
import {
  aFakturereQuery,
  antallSvar,
  manedPeriode,
  maSvares,
  sesongPeriode,
  snofallPeriode,
  snofallQuery,
  stederUtenKunde,
  visDager,
  type AFakturere as AFakturereData,
  type Fakturabesok,
  type KundeSum,
  type Periode,
} from "../../lib/afakturere";
import { aktivitetNavn, visBelop, visMinutter } from "../../lib/tekst";
import { fakturagrunnlagCsv, fakturagrunnlagPdf, lagre } from "../../lib/verdi";
import { ErrorText, Laster, PageHeader, SecondaryButton, TextButton, Tom } from "../../ui";
import { Segmenter } from "../../Velger";
import { MangelRader, naar, TidFelt, UtenKundeRad } from "./Mangler";

type Visning = "snofall" | "maned" | "sesong";

const antallOrd = (n: number, en: string, flere: string) => `${n} ${n === 1 ? en : flere}`;

export function AFakturere() {
  const [visning, setVisning] = useState<Visning>("snofall");
  const [tilbake, setTilbake] = useState(0);
  const snofall = useQuery(snofallQuery);
  const fall = snofall.data ?? [];
  const periode: Periode | null =
    visning === "maned" ? manedPeriode(tilbake) : visning === "sesong" ? sesongPeriode(tilbake) : fall[tilbake] ? snofallPeriode(fall[tilbake]) : null;
  const eldste = fall.at(-1)?.from;
  // Fastprisen faktureres når avtalen starter, ofte før noen har kjørt. Derfor kan man alltid bla et år tilbake.
  const harEldre =
    visning === "snofall" ? tilbake < fall.length - 1 : visning === "maned" ? tilbake < 12 : !!eldste && !!periode && periode.fra > eldste;
  const sum = useQuery({ ...aFakturereQuery(periode?.fra ?? "", periode?.til ?? ""), enabled: !!periode, placeholderData: keepPreviousData });

  return (
    <div className="space-y-5">
      <PageHeader title="Å fakturere">
        <Segmenter
          etikett="Periode"
          valg={[
            { verdi: "snofall", navn: "Snøfall" },
            { verdi: "maned", navn: "Måned" },
            { verdi: "sesong", navn: "Sesong" },
          ]}
          verdi={visning}
          onVelg={(v) => {
            setVisning(v);
            setTilbake(0);
          }}
        />
      </PageHeader>
      <ErrorText>{snofall.error?.message ?? sum.error?.message}</ErrorText>
      {snofall.isPending || (periode && sum.isPending) ? (
        <Laster />
      ) : !periode ? (
        snofall.isSuccess && (
          <Tom ikon="sno" tittel="Ingen har kjørt ennå">
            Etter første brøyting ser du her hva hver kunde skal betale.
          </Tom>
        )
      ) : (
        sum.data && (
          <div className={"space-y-5 " + (sum.isPlaceholderData ? "opacity-60" : "")}>
            <Oppsummering
              periode={periode}
              data={sum.data}
              eldre={harEldre ? () => setTilbake((n) => n + 1) : undefined}
              nyere={tilbake > 0 ? () => setTilbake((n) => n - 1) : undefined}
            />
            <Kundene data={sum.data} key={periode.fra + periode.til} />
          </div>
        )
      )}
    </div>
  );
}

function Oppsummering({ periode, data, eldre, nyere }: { periode: Periode; data: AFakturereData; eldre?: () => void; nyere?: () => void }) {
  const pdf = useMutation({ mutationFn: async () => lagre(await fakturagrunnlagPdf(periode.fra, periode.til)) });
  const csv = useMutation({ mutationFn: async () => lagre(await fakturagrunnlagCsv(periode.fra, periode.til)) });
  const mangler = antallSvar(data);
  const utenPris = data.without_customer.length > 0 || data.customers.some((k) => k.issues.some((m) => m.kind === "mangler_pris"));
  const pil = "grid size-12 shrink-0 place-items-center rounded-control text-text hover:bg-raised disabled:opacity-30";
  return (
    <section className="rounded-card bg-surface px-4 py-4 sm:px-6">
      <div className="-mx-3 flex items-center">
        <button type="button" className={pil} aria-label="Eldre" disabled={!eldre} onClick={eldre}>
          <Ikon navn="forrige" />
        </button>
        <h2 aria-live="polite" className="tall min-w-0 px-1 text-center font-semibold">
          {periode.navn}
        </h2>
        <button type="button" className={pil} aria-label="Nyere" disabled={!nyere} onClick={nyere}>
          <Ikon navn="neste" />
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div>
          <div className="tall text-3xl font-semibold tracking-tight">
            {visBelop(data.total_ore)} <span className="text-base font-normal tracking-normal text-muted">eks. mva</span>
          </div>
          <p className="tall mt-1 text-sm text-muted">
            {antallOrd(data.customers.length, "kunde", "kunder")}
            {mangler > 0 && <span className="text-warn"> · {mangler} trenger svar, så summen er ikke ferdig</span>}
          </p>
          {data.pending_ore > 0 && (
            <p className="tall text-sm text-muted">
              Blir {visBelop(data.total_ore + data.pending_ore)} hvis turene som venter på svar, ble kjørt.{utenPris && " Det som mangler pris, kommer i tillegg."}
            </p>
          )}
          {data.ongoing_trips > 0 && <p className="text-sm text-muted">{antallOrd(data.ongoing_trips, "tur pågår", "turer pågår")}, så tallene kan endre seg.</p>}
        </div>
        {data.customers.some((k) => k.lines.length > 0) && (
          <div className="flex flex-wrap gap-2">
            <SecondaryButton disabled={pdf.isPending} onClick={() => pdf.mutate()}>
              Last ned PDF
            </SecondaryButton>
            <SecondaryButton disabled={csv.isPending} onClick={() => csv.mutate()}>
              Til Excel
            </SecondaryButton>
          </div>
        )}
      </div>
      <ErrorText>{pdf.error?.message ?? csv.error?.message}</ErrorText>
    </section>
  );
}

const VIS_UTEN_KUNDE = 4;

function Kundene({ data }: { data: AFakturereData }) {
  const trenger = data.customers.filter((k) => k.issues.some(maSvares));
  const klare = data.customers.filter((k) => !k.issues.some(maSvares));
  const utenKunde = stederUtenKunde(data);
  const [alle, setAlle] = useState(false);
  const vist = alle || utenKunde.length <= VIS_UTEN_KUNDE + 1 ? utenKunde : utenKunde.slice(0, VIS_UTEN_KUNDE);
  const sporsmal = trenger.length + utenKunde.length > 0;
  return (
    // Spørsmålene og det som er klart står ved siden av hverandre når det er plass.
    <div className={"grid items-start gap-5 " + (sporsmal && klare.length > 0 ? "xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]" : "")}>
      {sporsmal && (
        <Gruppe tittel="Trenger svar">
          {trenger.map((k) => (
            <KundeRad key={k.customer_id} k={k} />
          ))}
          {vist.map((m) => (
            <UtenKundeRad key={m.site_id} m={m} />
          ))}
          {vist.length < utenKunde.length && (
            <li className="px-1 py-1 sm:px-3">
              <TextButton onClick={() => setAlle(true)}>Vis {utenKunde.length - vist.length} steder til uten kunde</TextButton>
            </li>
          )}
        </Gruppe>
      )}
      {klare.length > 0 && (
        <Gruppe tittel={sporsmal ? "Klare" : "Kunder"}>
          {klare.map((k) => (
            <KundeRad key={k.customer_id} k={k} />
          ))}
        </Gruppe>
      )}
      {data.customers.length + utenKunde.length === 0 && <p className="px-4 py-6 text-center text-muted">Ingenting å fakturere i perioden.</p>}
    </div>
  );
}

// Uten overflow-hidden: valglistene i radene må få stikke ut.
function Gruppe({ tittel, children }: { tittel: string; children: ReactNode }) {
  return (
    <section className="min-w-0 space-y-2">
      <h2 className="px-4 text-sm font-semibold text-muted sm:px-6">{tittel}</h2>
      <ul className="divide-y divide-line rounded-card bg-surface">{children}</ul>
    </section>
  );
}

/** Én linje om hva summen består av: «2 turer · 45 min · resten inngår i fastprisen». */
function kort(k: KundeSum): string {
  const n = (kind: string) => k.lines.filter((l) => l.kind === kind);
  const turer = n("per_tur").reduce((s, l) => s + l.quantity, 0);
  const min = n("per_time").reduce((s, l) => s + l.visits.reduce((m, v) => m + (v.minutes ?? 0), 0), 0);
  const jobber = n("per_jobb").reduce((s, l) => s + l.quantity, 0);
  const inkludert = k.included.reduce((s, i) => s + i.visits.length, 0);
  return [
    n("fastpris").length > 0 && "Fastpris",
    turer > 0 && antallOrd(turer, "tur", "turer"),
    min > 0 && visMinutter(min),
    jobber > 0 && antallOrd(jobber, "jobb", "jobber"),
    inkludert > 0 && `${antallOrd(inkludert, "tur", "turer")} inngår i avtalen`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function KundeRad({ k }: { k: KundeSum }) {
  const [apen, setApen] = useState(false);
  const mangler = k.issues.filter(maSvares);
  const notater = k.issues.filter((m) => !maSvares(m));
  const harDetaljer = k.lines.length + k.included.length + notater.length > 0;
  const belop =
    k.amount_ore > 0 ? (
      <span className="font-semibold">
        {visBelop(k.amount_ore)}
        {mangler.length > 0 && <span className="block text-sm font-normal text-muted">så langt</span>}
      </span>
    ) : mangler.length > 0 ? (
      <span className="text-sm text-warn">Ikke klar</span>
    ) : (
      <span className="text-sm text-muted">Inngår</span>
    );
  const innhold = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{k.customer_name}</span>
        {kort(k) && <span className="tall block text-sm text-muted">{kort(k)}</span>}
      </span>
      <span className="tall shrink-0 text-right">{belop}</span>
    </>
  );
  const rad = "flex min-h-16 w-full items-center gap-3 px-4 py-2.5 text-left sm:px-6";
  return (
    <li>
      {harDetaljer ? (
        <button type="button" aria-expanded={apen} onClick={() => setApen((v) => !v)} className={rad + " rounded-card hover:bg-raised"}>
          {innhold}
          <Ikon navn={apen ? "opp" : "ned"} className="shrink-0 text-muted" />
        </button>
      ) : (
        // Samme høyrekant som radene med pil.
        <div className={rad + " pr-13 sm:pr-15"}>{innhold}</div>
      )}
      {apen && <Detaljer k={k} notater={notater.map((m) => m.text)} />}
      {mangler.length > 0 && <MangelRader mangler={mangler} />}
    </li>
  );
}

/** Avtalen og turene bak summen. */
function Detaljer({ k, notater }: { k: KundeSum; notater: string[] }) {
  return (
    <div className="space-y-4 px-4 pt-1 pb-4 sm:px-6">
      {k.lines.map((l, i) => (
        <div key={i}>
          <div className="tall flex items-baseline justify-between gap-4">
            <span>
              {l.kind === "fastpris"
                ? "Fastpris"
                : l.kind === "per_time"
                  ? `${visMinutter(l.visits.reduce((s, v) => s + (v.minutes ?? 0), 0))} × ${visBelop(l.unit_price_ore)} per time`
                  : `${antallOrd(l.quantity, l.kind === "per_jobb" ? "jobb" : "tur", l.kind === "per_jobb" ? "jobber" : "turer")} × ${visBelop(l.unit_price_ore)}`}
            </span>
            <span className="font-semibold">{visBelop(l.amount_ore)}</span>
          </div>
          <div className="text-sm text-muted">{[l.description, l.site_name].filter(Boolean).join(" · ")}</div>
          <Besok visits={l.visits} />
        </div>
      ))}
      {k.included.map((i, n) => (
        <div key={n}>
          <div className="tall">
            {i.reason === "fastpris" ? `${antallOrd(i.visits.length, "tur", "turer")} inngår i fastprisen` : `${antallOrd(i.visits.length, "tur", "turer")} inngår, betales først etter tur ${i.after_visits}`}
          </div>
          <div className="tall text-sm text-muted">
            {i.agreement_name}
            {i.reason === "under_terskel" && ` · ${Math.min(i.visits_so_far ?? 0, i.after_visits ?? 0)} av ${i.after_visits} brukt`}
            {i.fixed_price_ore != null && i.fixed_price_ore > 0 && i.fixed_price_from && ` · ${visBelop(i.fixed_price_ore)} faktureres ${visDager(i.fixed_price_from, i.fixed_price_from)}`}
          </div>
          <Besok visits={i.visits} />
        </div>
      ))}
      {notater.map((t) => (
        <p key={t} className="text-sm text-warn">
          {t}. Rett det i avtalen hvis det ikke er meningen.
        </p>
      ))}
      <Link to="/kunder/$id" params={{ id: k.customer_id }} className="inline-flex min-h-12 items-center text-sm font-semibold text-link hover:underline">
        Se avtalen
      </Link>
    </div>
  );
}

const VIS_BESOK = 6;

function Besok({ visits }: { visits: Fakturabesok[] }) {
  const [alle, setAlle] = useState(false);
  const [endrer, setEndrer] = useState<string | null>(null);
  if (visits.length === 0) return null;
  const vist = alle || visits.length <= VIS_BESOK + 1 ? visits : visits.slice(0, VIS_BESOK);
  return (
    <ul className="tall mt-1 text-sm">
      {vist.map((v, i) => {
        const id = `${v.trip_id}${v.site_id}${i}`;
        return (
          <li key={id} className="flex flex-wrap items-center gap-x-3">
            <span className="min-w-0 flex-1 py-1.5">
              {naar(v.at)}
              <span className="text-muted">
                {" "}
                · {[v.site_name, v.driver, ...v.activities.filter((a) => a !== "broyting").map((a) => aktivitetNavn[a])].join(" · ")}
              </span>
            </span>
            {v.minutes != null &&
              (v.trip_id ? (
                <TextButton className="tall text-sm" aria-expanded={endrer === id} aria-label={`Endre tiden, nå ${v.minutes} minutter`} onClick={() => setEndrer(endrer === id ? null : id)}>
                  {visMinutter(v.minutes)}
                </TextButton>
              ) : (
                <span className="px-3">{visMinutter(v.minutes)}</span>
              ))}
            {v.trip_id && (
              <Link to="/turlogg" search={{ id: v.trip_id }} aria-label={`Se turen ${naar(v.at)}`} className="inline-flex min-h-12 items-center px-1 font-medium text-link hover:underline">
                Se turen
              </Link>
            )}
            {endrer === id && v.trip_id && (
              <div className="w-full pb-2">
                <TidFelt trip_id={v.trip_id} site_id={v.site_id} forslag={v.minutes ?? null} ferdig={() => setEndrer(null)} />
              </div>
            )}
          </li>
        );
      })}
      {vist.length < visits.length && (
        <li>
          <TextButton className="-ml-3 text-sm" onClick={() => setAlle(true)}>
            Vis {visits.length - vist.length} til
          </TextButton>
        </li>
      )}
    </ul>
  );
}
