// Utkall: det som pågår øverst med svarene, nytt utkall under, og de forrige nederst. Sjåføren ser og svarer på sine egne.
import { useQuery } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { utkallOverskrift, utkallRader } from "@spjelkdrift/api";
import { orgQuery } from "../../lib/queries";
import { datoOgKlokke, klokke } from "../../lib/tekst";
import { isoDato, plussDager } from "../../lib/timer";
import { meldSett, useUtkall, utkallQuery, type Utkall as UtkallT } from "../../lib/utkall";
import { appRoute } from "../../router";
import { Empty, ErrorText, Laster, PageHeader, PrimaryButton, SecondaryButton, TextButton } from "../../ui";
import { Segmenter } from "../../Velger";
import { NyttUtkall } from "./NyttUtkall";
import { Tavle } from "./Tavle";

const tid = (iso: string) => datoOgKlokke(iso, { weekday: "short", day: "numeric", month: "short" });

export function Utkall() {
  const { orgId, me } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const leder = org.data?.role === "administrator" || org.data?.role === "driftsleder";
  const [fra] = useState(() => isoDato(plussDager(new Date(), -7)));
  const liste = useQuery(utkallQuery(fra));
  const { id: valgtId, nytt: startNytt } = useSearch({ strict: false }) as { id?: string; nytt?: boolean };
  const [nytt, setNytt] = useState(!!startNytt);
  const pagar = (liste.data ?? []).filter((u) => u.active);
  const tidligere = (liste.data ?? []).filter((u) => !u.active);
  const klar = org.isSuccess && !liste.isPending;
  const visSkjema = leder && (pagar.length === 0 || nytt);

  return (
    <div className="space-y-6">
      <PageHeader title={!leder ? "Utkall" : pagar.length > 0 ? utkallOverskrift(pagar.flatMap((u) => utkallRader(u))) : "Kall ut sjåfører"} />
      <ErrorText>{liste.error?.message}</ErrorText>
      {!klar && !liste.isError && <Laster />}
      {klar && pagar.map((u) => <MittSvar key={u.id} u={u} megId={me.user.id} visUtkall={!leder} />)}
      {klar && leder && pagar.map((u) => <Tavle key={u.id} u={u} valgt={pagar.length > 1 && u.id === valgtId} />)}
      {klar && !leder && pagar.length === 0 && <Empty>Du er ikke kalt ut nå.</Empty>}
      {klar && leder && pagar.length > 0 && !nytt && <TextButton onClick={() => setNytt(true)}>Kall ut flere</TextButton>}
      {(klar || liste.isError) && visSkjema && <NyttUtkall pagar={pagar} ferdig={() => setNytt(false)} />}
      {leder && tidligere.length > 0 && (
        <section className="space-y-2">
          <h2 className="px-4 text-sm font-semibold text-muted">Siste uke</h2>
          <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
            {tidligere.map((u) => (
              <Tidligere key={u.id} u={u} apen={u.id === valgtId} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Tidligere({ u, apen }: { u: UtkallT; apen: boolean }) {
  const rader = utkallRader(u);
  const kjort = rader.filter((r) => r.tilstand === "ute" || r.tilstand === "ferdig").length;
  return (
    <li>
      <details open={apen}>
        <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2.5 hover:bg-raised">
          <span className="min-w-0">
            <span className="block truncate font-semibold">{u.title}</span>
            <span className="tall block truncate text-sm text-muted">{[tid(u.created_at), u.created_by_name, u.note].filter(Boolean).join(" · ")}</span>
          </span>
          <span className="tall shrink-0 text-sm text-muted">{u.cancelled_at ? `Avlyst ${klokke(u.cancelled_at)}` : `${kjort} av ${rader.length} kjørte`}</span>
        </summary>
        <ul className="px-4 pb-3 text-sm">
          {rader.map((r) => (
            <li key={r.id} className="tall flex min-h-9 items-center justify-between gap-3">
              <span className="truncate">{[r.rute, r.sjafor].filter(Boolean).join(" · ")}</span>
              <span className="shrink-0 text-muted">{r.tilstand === "ferdig" || r.tilstand === "ute" ? r.tekst : r.tilstand === "nei" ? "Kunne ikke" : r.tilstand === "kommer" ? "Svarte ja" : "Svarte ikke"}</span>
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

type Om = "15" | "30" | "45" | "60";

/** Svaret til den som selv er kalt ut. En leder kan også stå på en rute. */
export function MittSvar({ u, megId, visUtkall }: { u: UtkallT; megId: string; visUtkall: boolean }) {
  const { svar } = useUtkall(u.id);
  const [om, setOm] = useState<Om>("30");
  const mitt = u.answers.find((a) => a.user_id === megId);
  const usett = mitt?.answer === "venter" && !mitt.seen_at;
  useEffect(() => {
    // Går det ikke, prøves det igjen neste gang siden åpnes. Sjåføren skal ikke se noe til det.
    if (usett) meldSett(u.id).catch(() => {});
  }, [u.id, usett]);
  if (!mitt || mitt.trip || (mitt.answer !== "venter" && !visUtkall)) return null;
  const mine = u.routes.filter((r) => r.user_id === megId).map((r) => r.name);
  const ja = () => svar.mutate({ answer: "ja", ready_at: u.start_at ?? new Date(Date.now() + Number(om) * 60_000).toISOString() });
  return (
    <section className="space-y-4 rounded-card bg-surface p-4">
      <div>
        <h2 className="font-semibold">{mine.length > 0 ? mine.join(" og ") : "Du er kalt ut"}</h2>
        <p className="tall text-sm text-muted">{[u.title, u.created_by_name, u.note && `«${u.note}»`].filter(Boolean).join(" · ")}</p>
        {mitt.answer !== "venter" && <p className="tall mt-1 text-sm">{mitt.answer === "nei" ? "Du svarte at du ikke kan." : mitt.ready_at ? `Du svarte at du er klar ${klokke(mitt.ready_at)}.` : "Du svarte at du kommer."}</p>}
      </div>
      {mitt.answer !== "ja" && (
        <div className="flex flex-wrap items-center gap-3">
          {!u.start_at && (
            <Segmenter
              etikett="Når er du klar"
              valg={[
                { verdi: "15", navn: "15 min" },
                { verdi: "30", navn: "30 min" },
                { verdi: "45", navn: "45 min" },
                { verdi: "60", navn: "1 time" },
              ]}
              verdi={om}
              onVelg={setOm}
            />
          )}
          <PrimaryButton className="px-6 sm:w-auto" disabled={svar.isPending} onClick={ja}>
            {u.start_at ? `Jeg kommer ${klokke(u.start_at)}` : `Klar om ${om === "60" ? "1 time" : `${om} min`}`}
          </PrimaryButton>
        </div>
      )}
      {mitt.answer !== "nei" && (
        <SecondaryButton disabled={svar.isPending} onClick={() => svar.mutate({ answer: "nei" })}>
          {mitt.answer === "ja" ? "Kan ikke likevel" : "Kan ikke"}
        </SecondaryButton>
      )}
      <ErrorText>{svar.error?.message}</ErrorText>
    </section>
  );
}
