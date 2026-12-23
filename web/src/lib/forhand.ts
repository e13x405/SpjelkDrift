// Henter det en side trenger på forhånd: når musa er over lenken, eller i det siden åpnes. Ingen sider venter på
// dette. Spørringene her må være de samme som siden selv bruker, ellers hentes det dobbelt. Feil vises av siden.
import type { QueryClient } from "@tanstack/react-query";
import type { AnyRouter } from "@tanstack/react-router";
import { aFakturereQuery, snofallQuery } from "./afakturere";
import { appeneFra, erLeder } from "./apper";
import { profilQuery } from "./avtaler";
import { invitasjonerQuery, medlemmerQuery } from "./brukere";
import {
  alleKunderQuery,
  alleRuterQuery,
  alleStederQuery,
  aktivTurQuery,
  avtalerQuery,
  heltSporQuery,
  kunderQuery,
  liveQuery,
  ruterDatoQuery,
  ruterQuery,
  stederQuery,
  turAvvikQuery,
  turloggQuery,
  turQuery,
} from "./drift";
import { brukereQuery } from "./kjerne";
import { maskinerQuery } from "./maskiner";
import { orgQuery } from "./queries";
import { isoDato, plussDager, sesongStart } from "./timer";
import { utkallQuery } from "./utkall";

interface Sted {
  context: { queryClient: QueryClient; orgId: string | null };
  location: { search: Record<string, unknown> };
}

const dag = (n = 0) => isoDato(plussDager(new Date(), n));

/** Kunder, avtaler, Live og brukerlisten er bare for ledere. Før rollen er lest hentes de ikke på forhånd. */
const forLeder = (qc: QueryClient, orgId: string) => erLeder(qc.getQueryData(orgQuery(orgId).queryKey)?.role);

/** Uten bedrift (ny bruker, support som er avsluttet) er det ingenting å hente. */
const naar = (hent: (qc: QueryClient, s: Sted, orgId: string) => void) => (s: Sted) => {
  if (s.context.orgId) hent(s.context.queryClient, s, s.context.orgId);
};

function kundelister(qc: QueryClient, _s: Sted, orgId: string) {
  void qc.prefetchQuery(stederQuery);
  void qc.prefetchQuery(ruterQuery);
  if (!forLeder(qc, orgId)) return;
  void qc.prefetchQuery(kunderQuery);
  void qc.prefetchQuery(avtalerQuery);
}

export const forhand = {
  hjem: naar((qc, _s, orgId) => {
    // Hjem ser ulik ut etter hva bedriften bruker. Bare sidene for Sesong hentes på forhånd.
    void qc
      .ensureQueryData(orgQuery(orgId))
      .then((org) => {
        const a = appeneFra(org.modules);
        const leder = erLeder(org.role);
        if (!a.sesong || (leder && (a.bygg || a.penger || a.mannskap))) return;
        void qc.prefetchQuery(ruterDatoQuery(dag()));
        void qc.prefetchQuery(turloggQuery(dag(-6), dag()));
        void qc.prefetchQuery(utkallQuery(dag(-1)));
        void qc.prefetchQuery(stederQuery);
        if (!leder) return void qc.prefetchQuery(aktivTurQuery);
        void qc.prefetchQuery(liveQuery);
        void qc.prefetchQuery(turAvvikQuery);
        void qc.prefetchQuery(kunderQuery);
        void qc.prefetchQuery(avtalerQuery);
      })
      .catch(() => {});
  }),
  live: naar((qc) => {
    void qc.prefetchQuery(liveQuery);
    void qc.prefetchQuery(stederQuery);
    void qc.prefetchQuery(ruterDatoQuery(dag()));
    void qc.prefetchQuery(turloggQuery(dag(-1), dag()));
  }),
  utkall: naar((qc, _s, orgId) => {
    void qc.prefetchQuery(utkallQuery(dag(-7)));
    if (!forLeder(qc, orgId)) return;
    void qc.prefetchQuery(liveQuery);
    void qc.prefetchQuery(ruterDatoQuery(dag()));
  }),
  ruter: naar((qc, _s, orgId) => {
    void qc.prefetchQuery(ruterDatoQuery(dag()));
    void qc.prefetchQuery(stederQuery);
    if (!forLeder(qc, orgId)) return;
    void qc.prefetchQuery(liveQuery);
    void qc.prefetchQuery(turloggQuery(sesongStart(), dag()));
    void qc.prefetchQuery(brukereQuery);
  }),
  rute: naar((qc) => {
    void qc.prefetchQuery(ruterQuery);
    void qc.prefetchQuery(stederQuery);
    void qc.prefetchQuery(kunderQuery);
    void qc.prefetchQuery(medlemmerQuery);
    void qc.prefetchQuery(maskinerQuery);
  }),
  turlogg: naar((qc, { location: { search } }, orgId) => {
    const tekst = (v: unknown) => (typeof v === "string" ? v : undefined);
    void qc.prefetchQuery(turloggQuery(dag(-6), dag(), { rute: tekst(search.rute), sted: tekst(search.sted) }));
    if (forLeder(qc, orgId)) void qc.prefetchQuery(brukereQuery);
    void qc.prefetchQuery(stederQuery);
    void qc.prefetchQuery(alleRuterQuery);
    const id = tekst(search.id);
    if (id) {
      void qc.prefetchQuery(turQuery(id));
      void qc.prefetchQuery(heltSporQuery(id));
    }
  }),
  aFakturere: naar((qc) => {
    void qc
      .fetchQuery(snofallQuery)
      .then(([siste]) => siste && qc.prefetchQuery(aFakturereQuery(siste.from, siste.to)))
      .catch(() => {});
  }),
  kunder: naar((qc, s, orgId) => {
    if (s.location.search.vis !== "arkiv" || !forLeder(qc, orgId)) return kundelister(qc, s, orgId);
    void qc.prefetchQuery(alleKunderQuery);
    void qc.prefetchQuery(alleStederQuery);
    void qc.prefetchQuery(avtalerQuery);
    void qc.prefetchQuery(ruterQuery);
  }),
  kunde: naar(kundelister),
  sted: naar(kundelister),
  bedrift: naar((qc) => void qc.prefetchQuery(profilQuery)),
  brukere: naar((qc) => {
    void qc.prefetchQuery(medlemmerQuery);
    void qc.prefetchQuery(invitasjonerQuery);
  }),
};

/**
 * Laster koden til sidene mens nettleseren ellers er ledig, én om gangen, så det første klikket ikke venter på den.
 * Bare koden, ikke data. Hoppes over når brukeren sparer på mobildata. Gir en funksjon som stopper.
 */
export function lastSideneStille(router: AnyRouter, stier: string[]): () => void {
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return () => {};
  const ko = [...new Set(stier)];
  let stoppet = false;
  const neste = () => {
    const sti = ko.shift();
    if (stoppet || !sti) return;
    const rute = router.routesByPath[sti];
    void Promise.resolve(rute && router.loadRouteChunk(rute)).then(ledig, ledig);
  };
  // Safari har ikke requestIdleCallback.
  const ledig = () => void (window.requestIdleCallback ? window.requestIdleCallback(neste, { timeout: 3000 }) : setTimeout(neste, 200));
  const start = setTimeout(ledig, 1000);
  return () => {
    stoppet = true;
    clearTimeout(start);
  };
}
