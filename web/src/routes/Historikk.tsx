// Historikk for én ting (avvik, oppgave, sted …): hvem gjorde hva og når. Bare ledelsen ser den,
// og den hentes først når den åpnes.
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Ikon } from "../ikoner";
import { beskriv, emne, endredeFelt, hvem, endringsloggQuery, lenke, verdi, type Logglinje } from "../lib/endringslogg";
import { orgQuery } from "../lib/queries";
import { appRoute } from "../router";
import { ErrorText, Laster, TextButton } from "../ui";

export const tid = (iso: string) => new Date(iso).toLocaleString("nb-NO", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function Historikk({ entity, id }: { entity: string; id: string }) {
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const [apen, setApen] = useState(false);
  const leder = org.data?.role === "administrator" || org.data?.role === "driftsleder";
  if (!leder) return null;
  return (
    <div className="rounded-control border border-line">
      <button
        type="button"
        onClick={() => setApen((a) => !a)}
        aria-expanded={apen}
        className="flex min-h-12 w-full items-center justify-between gap-3 px-3 text-left font-semibold"
      >
        Historikk
        <Ikon navn={apen ? "opp" : "ned"} />
      </button>
      {apen && (
        <div className="border-t border-line p-3">
          <Linjer filter={{ entity, entity_id: id }} medTing={false} />
        </div>
      )}
    </div>
  );
}

/** Liste over logglinjer med «Vis flere». Brukes både i historikken og på endringsloggsiden. */
export function Linjer({ filter, medTing = true, medLenke = false }: { filter: { entity?: string; entity_id?: string; user_id?: string }; medTing?: boolean; medLenke?: boolean }) {
  const logg = useInfiniteQuery(endringsloggQuery(filter, medTing ? 50 : 20));
  const linjer = logg.data?.pages.flatMap((p) => p.entries) ?? [];
  if (logg.isPending) return <Laster rader={3} ramme={false} />;
  return (
    <div className="space-y-2">
      <ErrorText>{logg.error?.message}</ErrorText>
      {logg.isSuccess && linjer.length === 0 && <p className="text-sm text-muted">Ingen endringer er logget.</p>}
      <ol className="divide-y divide-line">
        {linjer.map((l) => (
          <Linje key={l.id} l={l} medTing={medTing} medLenke={medLenke} />
        ))}
      </ol>
      {logg.hasNextPage && (
        <TextButton onClick={() => logg.fetchNextPage()} disabled={logg.isFetchingNextPage}>
          {logg.isFetchingNextPage ? "Henter …" : "Vis eldre"}
        </TextButton>
      )}
    </div>
  );
}

function Linje({ l, medTing, medLenke }: { l: Logglinje; medTing: boolean; medLenke: boolean }) {
  const [detaljer, setDetaljer] = useState(false);
  const felt = endredeFelt(l);
  const til = medLenke ? lenke(l) : null;
  const harBilde = l.before != null || l.after != null;
  const tittel = beskriv(l, medTing);
  const hva = emne(l);
  return (
    <li className="py-2 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span>
          <span className="font-semibold">
          {til ? (
            <Link to={til.to as never} search={til.search as never} params={til.params as never} className="text-link underline-offset-2 hover:underline">
              {tittel}
            </Link>
          ) : (
            tittel
          )}
          </span>
          {hva && <span className="text-muted"> · {hva}</span>}
        </span>
        <span className="tall shrink-0 text-muted">{tid(l.at)}</span>
      </div>
      <div className="text-muted">
        {hvem(l)}
        {felt.length > 0 && ` · ${felt.join(", ")}`}
      </div>
      {harBilde && felt.length > 0 && (
        <>
          <button type="button" onClick={() => setDetaljer((d) => !d)} className="mt-1 min-h-12 text-link underline-offset-2 hover:underline">
            {detaljer ? "Skjul endringen" : "Vis endringen"}
          </button>
          {detaljer && <Endring l={l} />}
        </>
      )}
    </li>
  );
}

function Endring({ l }: { l: Logglinje }) {
  const for_ = (l.before ?? {}) as Record<string, unknown>;
  const etter = (l.after ?? {}) as Record<string, unknown>;
  const felt = l.changed_fields.filter((f) => f !== "id" && f !== "organization_id" && f !== "updated_at" && f !== "created_at");
  const navn = endredeFelt({ ...l, changed_fields: felt });
  return (
    <dl className="mt-1 space-y-1 rounded-control bg-raised p-2">
      {felt.map((f, i) => (
        <div key={f} className="grid gap-x-2 sm:grid-cols-[8rem_1fr]">
          <dt className="text-muted">{navn[i]}</dt>
          <dd className="min-w-0 break-words">
            <span className="text-muted line-through">{verdi(for_[f])}</span> → {verdi(etter[f])}
          </dd>
        </div>
      ))}
    </dl>
  );
}
