// Et utkall som pågår: rute for rute hvem som kommer. Mangler en rute sjåfør, løser lederen det rett i raden.
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { boKontaktes, utkallRader, utkallSms, type UtkallRad, type UtkallTilstand } from "@spjelkdrift/api";
import { Profilbilde } from "../../Profilbilde";
import { bekreft } from "../../lib/bekreft";
import { kollegerQuery } from "../../lib/brukere";
import { ruterQuery } from "../../lib/drift";
import { klokke } from "../../lib/tekst";
import { useUtkall, type Utkall } from "../../lib/utkall";
import { ErrorText, TextButton } from "../../ui";
import { Velger } from "../../Velger";
import { TilgangVarsel, useTilgang } from "../ruter/Tilgang";
import { useSjaforer } from "../oversikt/RuteRad";

const prikk: Record<UtkallTilstand, string> = { mangler: "bg-crit", nei: "bg-crit", venter: "bg-muted", kommer: "bg-ok", ute: "bg-ok", ferdig: "bg-ok" };

/** `bareVenter`: vis bare dem som ikke er ute ennå, når resten står i kartet ved siden av. */
export function Tavle({ u, bareVenter = false, valgt = false }: { u: Utkall; bareVenter?: boolean; valgt?: boolean }) {
  const { avlys } = useUtkall(u.id);
  const alle = utkallRader(u);
  const rader = bareVenter ? alle.filter((r) => r.tilstand !== "ute" && r.tilstand !== "ferdig") : alle;
  async function spor() {
    if (await bekreft({ tekst: "Avlyse utkallet?", detalj: "De som ikke har begynt å kjøre, får beskjed om at de slipper.", ja: "Avlys" })) avlys.mutate();
  }
  return (
    <section aria-label={u.title} className={"rounded-card bg-surface " + (valgt ? "ring-1 ring-link" : "")}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 px-4 pt-2 pb-1">
        <div className="min-w-0 py-1">
          <h2 className="font-semibold">{bareVenter ? "Ikke ute ennå" : u.title}</h2>
          <p className="tall text-sm text-muted">{[bareVenter && u.title, `${bareVenter ? "sendt" : "Sendt"} ${klokke(u.created_at)}`, u.note && `«${u.note}»`].filter(Boolean).join(" · ")}</p>
        </div>
        <TextButton className="-mr-3" disabled={avlys.isPending} onClick={() => void spor()}>
          Avlys
        </TextButton>
      </div>
      {avlys.error && (
        <div className="px-4 pb-3">
          <ErrorText>{avlys.error.message}</ErrorText>
        </div>
      )}
      <ul className="divide-y divide-line border-t border-line" aria-live="polite">
        {rader.map((r) => (
          <Rad key={r.id} u={u} r={r} />
        ))}
      </ul>
    </section>
  );
}

function Rad({ u, r }: { u: Utkall; r: UtkallRad }) {
  const { giTil } = useUtkall(u.id);
  const [bytter, setBytter] = useState(false);
  const kolleger = useQuery(kollegerQuery);
  const sjaforer = useSjaforer();
  const tilgang = useTilgang();
  const ruter = useQuery(ruterQuery);
  const steder = ruter.data?.find((x) => x.id === r.ruteId)?.site_ids ?? [];
  const nr = kolleger.data?.find((k) => k.id === r.sjaforId)?.phone;
  const utenSjafor = r.tilstand === "mangler" || r.tilstand === "nei";
  const kanBytte = !!r.ruteId && r.tilstand !== "ute" && r.tilstand !== "ferdig";
  // De som alt har sagt nei, står nederst, og sies fra om.
  const valg = sjaforer
    .filter((s) => s.id !== r.sjaforId)
    .map((s) => {
      const svar = u.answers.find((a) => a.user_id === s.id);
      const rute = u.routes.find((x) => x.user_id === s.id)?.name;
      return { ...s, detalj: svar?.answer === "nei" ? "Kan ikke" : (rute ?? "Ikke kalt ut"), rang: svar?.answer === "nei" ? 2 : rute ? 1 : 0 };
    })
    .sort((a, b) => a.rang - b.rang);
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="relative shrink-0">
          <Profilbilde brukerId={r.sjaforId ?? undefined} navn={r.sjafor ?? "?"} className="size-11 bg-line" />
          <span aria-hidden className={"absolute -right-0.5 -bottom-0.5 size-3.5 rounded-full border-2 border-surface " + (r.haster && !utenSjafor ? "bg-warn" : prikk[r.tilstand])} />
        </span>
        <div className="min-w-0 flex-[1_1_8rem]">
          <div className="truncate font-semibold">{r.rute ?? r.sjafor}</div>
          {r.rute && r.sjafor && <div className="truncate text-sm text-muted">{r.sjafor}</div>}
          <div className={"tall text-sm " + (utenSjafor ? "text-crit" : r.haster ? "text-warn" : "")}>{r.tekst}</div>
          {kanBytte && !utenSjafor && <TilgangVarsel steder={steder} id={r.sjaforId} navn={r.sjafor} />}
          {kolleger.data && !nr && boKontaktes(r) && <div className="text-sm text-muted">Mangler telefonnummer</div>}
        </div>
        <div className="-mr-3 flex items-center">
          {nr && r.tilstand !== "ferdig" && !utenSjafor && (
            <a href={`tel:${nr.replace(/[^\d+]/g, "")}`} title={nr} className="inline-flex min-h-12 items-center rounded-control px-3 font-medium text-link hover:bg-raised">
              Ring
            </a>
          )}
          {/* Bare på telefon: der åpnes Meldinger med teksten ferdig skrevet. */}
          {nr && boKontaktes(r) && (
            <a href={`sms:${nr.replace(/[^\d+]/g, "")}?&body=${encodeURIComponent(utkallSms(u, r))}`} className="hidden min-h-12 items-center rounded-control px-3 font-medium text-link hover:bg-raised pointer-coarse:inline-flex">
              SMS
            </a>
          )}
          {kanBytte && !utenSjafor && (
            <TextButton aria-expanded={bytter} onClick={() => setBytter((v) => !v)}>
              {bytter ? "Lukk" : "Bytt"}
            </TextButton>
          )}
        </div>
        {kanBytte && (utenSjafor || bytter) && (
          <div className="w-full sm:pl-14">
            <Velger
              etikett={`Gi ${r.rute} til`}
              plassholder={giTil.isPending ? "Sender …" : "Velg hvem som skal spørres"}
              skjulEtikett
              autoFocus={bytter}
              valg={tilgang.merk(valg, steder)}
              verdi=""
              onVelg={(sjafor) => sjafor && giTil.mutate({ rute: r.ruteId!, sjafor }, { onSuccess: () => setBytter(false) })}
            />
          </div>
        )}
        {giTil.error && (
          <div className="w-full">
            <ErrorText>{giTil.error.message}</ErrorText>
          </div>
        )}
      </div>
    </li>
  );
}
