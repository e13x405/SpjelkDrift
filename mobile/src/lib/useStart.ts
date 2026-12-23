// Det som skjer før turen: hvilken rute som er valgt, utkall som venter på svar, varsler, og selve starten.
// Brukes av kartet (bedrifter med bare Brøyting) og av «Nå» (bedrifter med flere apper).
import type { Schemas } from "@spjelkdrift/api";
import { router, useFocusEffect } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useRef, useState } from "react";
import { lesNokkel, skrivMellomlager } from "./lager";
import { erKlar, klarTilStart, useTilgang } from "./posisjonstilgang";
import type { Aktivitet, Rute } from "./sesongdrift";
import { registrerPush } from "./push";
import { api, useSession } from "./session";
import { useTur } from "./tur";
import { useMeg } from "./useMeg";
import { harSvart, meldSett, mittSvar, svarPaaUtkall, taValget } from "./utkall";
import { klokke } from "./klokke";

const SIST_RUTE = "sd.sist.rute";
const POSISJON_VIST = "posisjon_vist";

export function useStart() {
  const { orgId } = useSession();
  const { klar, tur, ruter, start, oppfrisk, velgAktivitet } = useTur();
  const { me, org, hent, modul, kanKjore } = useMeg();
  const [valgtRute, setValgtRute] = useState<string | null>(null);
  const [starter, setStarter] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);
  const [sistRute, setSistRute] = useState<string | null>(null);
  const [sistLastet, setSistLastet] = useState(false);
  const forvalgt = useRef(false);
  const [uleste, setUleste] = useState(0);
  const [utkall, setUtkall] = useState<Schemas["Callout"][]>([]);
  // Svarene huskes utenfor skjermen. Denne tegner kartet på nytt når et utkall er besvart her.
  const [, tegnPaaNytt] = useState(0);

  // Rutene som er tildelt meg (fast sjåfør) kommer først.
  const dineRuter = ruter.filter((r) => {
    const a = tildeling(r);
    return a?.user_id && a.user_id === me?.user.id;
  });

  // Ruten er valgt på forhånd, så det vanlige er ett trykk på «Start tur»: en rute som er tildelt meg
  // (den jeg kjørte sist av dem), ellers ruten jeg kjørte sist.
  useEffect(() => {
    SecureStore.getItemAsync(SIST_RUTE)
      .then((id) => setSistRute(id || null))
      .catch(() => {})
      .finally(() => setSistLastet(true));
  }, []);
  useEffect(() => {
    if (forvalgt.current || !sistLastet || ruter.length === 0 || !me) return;
    forvalgt.current = true;
    const id = (dineRuter.find((r) => r.id === sistRute) ?? dineRuter[0])?.id ?? (ruter.some((r) => r.id === sistRute) ? sistRute : null);
    if (id) setValgtRute((v) => v ?? id);
  }, [sistLastet, ruter, me, sistRute]);

  // En annen bedrift har egne ruter og utkall.
  const forrigeOrg = useRef(orgId);
  useEffect(() => {
    if (!orgId) return;
    if (forrigeOrg.current && forrigeOrg.current !== orgId) {
      setUtkall([]);
      setValgtRute(null);
      forvalgt.current = false;
    }
    forrigeOrg.current = orgId;
    void oppfrisk();
  }, [orgId]);

  /** Ruten og arbeidet sjåføren sa ja til, står klart til «Start tur». */
  function brukValget() {
    const v = taValget();
    if (v?.aktivitet) void velgAktivitet(v.aktivitet);
    if (!v?.rute) return;
    forvalgt.current = true;
    setValgtRute(v.rute);
    void oppfrisk();
  }

  // Utkall og uleste varsler hentes hver gang skjermen vises, og når en tur er slutt.
  useFocusEffect(
    useCallback(() => {
      if (!orgId || tur) return;
      brukValget();
      // Apper slått av eller på på web skal gjelde neste gang skjermen vises.
      hent();
      const header = { "x-org-id": orgId };
      const les = () => {
        api
          .GET("/api/utkall", { params: { header } })
          .then(({ data }) => setUtkall(data ?? []))
          .catch(() => {});
        api
          .GET("/api/varsler", { params: { header } })
          .then(({ data }) => setUleste(data?.unread ?? 0))
          .catch(() => {});
      };
      les();
      // Et utkall skal dukke opp av seg selv mens appen ligger framme.
      const id = setInterval(les, 30_000);
      return () => clearInterval(id);
    }, [orgId, hent, !!tur]),
  );

  // Første gang en sjåfør åpner appen: forklar posisjonen før telefonen spør, og ikke midt i en utrykning.
  // Bare én gang. Etterpå står varselet på skjermen til det er rettet. Lov til varsler spørres det om til slutt, så
  // telefonen ikke stiller to spørsmål oppå hverandre.
  const { tilgang, les: lesTilgangen } = useTilgang();
  const skalKjore = kanKjore && !!me && modul("sesongdrift");
  const forklart = useRef(false);
  useFocusEffect(lesTilgangen);
  useEffect(() => {
    if (forklart.current || !klar || tur || !me || !org || !tilgang) return;
    forklart.current = true;
    if (!skalKjore || erKlar(tilgang)) return void registrerPush(true);
    void lesNokkel<boolean>(POSISJON_VIST).then(async (vist) => {
      if (vist) return registrerPush(true);
      await skrivMellomlager(POSISJON_VIST, true);
      router.push("/posisjon");
    });
  }, [klar, !!tur, !!me, !!org, skalKjore, tilgang]);

  const aktive = utkall.filter((u) => u.active);
  // En leder får alle utkallene. Rutene i det er da ikke bare hens egne.
  const ubesvarteUtkall = aktive.filter((u) => !harSvart(u, me?.user.id)).map((u) => minDel(u, me?.user.id));
  /** Utkallet jeg har sagt ja til, til jeg starter turen. */
  const lovet = aktive.find((u) => mittSvar(u, me?.user.id)?.answer === "ja" && !mittSvar(u, me?.user.id)?.trip) ?? null;
  const vist = ubesvarteUtkall[0]?.id;
  useEffect(() => {
    if (vist) meldSett(vist);
  }, [vist]);

  async function svar(u: Schemas["Callout"], answer: "ja" | "nei", klar?: Date) {
    const lagret = svarPaaUtkall(u, me?.user.id, answer, klar);
    brukValget();
    tegnPaaNytt((n) => n + 1);
    await lagret;
  }

  // En rute som er borte (slettet) skal ikke bli stående valgt.
  const rute = ruter.find((r) => r.id === valgtRute);

  /** Gir true når turen er i gang. Velges ruten eller jobben i samme trykk, sendes de med, for tilstanden er ikke oppdatert ennå. */
  async function startTur(valgt: { rute?: Rute | null; jobb?: Aktivitet } = {}): Promise<boolean> {
    const kjores = valgt.rute === undefined ? (rute ?? null) : valgt.rute;
    if (!(await klarTilStart())) return false;
    setStarter(true);
    setFeil(null);
    const melding = await start(kjores, undefined, undefined, valgt.jobb);
    if (!melding) {
      setSistRute(kjores?.id ?? null);
      void SecureStore.setItemAsync(SIST_RUTE, kjores?.id ?? "").catch(() => {});
    }
    setStarter(false);
    setFeil(melding);
    return !melding;
  }

  const sorterteRuter = [...ruter].sort(
    (a, b) => Number(dineRuter.includes(b)) - Number(dineRuter.includes(a)) || Number(b.id === sistRute) - Number(a.id === sistRute),
  );

  return { rute, setValgtRute, dineRuter, sorterteRuter, sistRute, startTur, starter, feil, uleste, ubesvarteUtkall, lovet, svar, tilgang, skalKjore };
}

/** Utkallet slik det gjelder meg: bare rutene jeg er spurt om. */
export function minDel(u: Schemas["Callout"], meg: string | undefined): Schemas["Callout"] {
  if (u.routes.length === 0) return u;
  const routes = u.routes.filter((r) => r.user_id === meg);
  return { ...u, routes, route_id: routes[0]?.route_id, route_name: routes.length > 0 ? routes.map((r) => r.name).join(" og ") : null };
}

export const antallSteder = (r: Rute) => (r.site_ids.length === 1 ? "1 sted" : `${r.site_ids.length} steder`);

export const visTid = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} t${m % 60 ? ` ${m % 60} min` : ""}`);

/** «8 steder · ca. 1 t 35 min» */
export const omRuten = (r: Rute) => [antallSteder(r), r.estimate?.sites_with_time ? `ca. ${visTid(r.estimate.minutes)}` : null].filter(Boolean).join(" · ");

/** Hvem som kjører i natt: byttet for i dag hvis det finnes, ellers den faste (og for ruter i gammelt mellomlager). */
export function tildeling(r: Rute) {
  return r.assignment_for_date ?? r.assignment;
}

/** «· din rute · Volvo L60» eller «· sist kjørt», til linjen under rutenavnet. */
export function ruteMerke(r: Rute, din: boolean, sistRute: string | null): string {
  const maskin = tildeling(r)?.equipment_name;
  if (din) return ` · din rute${maskin ? ` · ${maskin}` : ""}`;
  if (r.id === sistRute) return " · sist kjørt";
  const navn = tildeling(r)?.user_name;
  return navn ? ` · ${navn}` : "";
}

/** «i dag kl. 05.12», «i går kl. 22.40» eller «14. des.». */
export function naar(iso: string): string {
  const t = new Date(iso);
  const dag = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dager = Math.round((dag(new Date()) - dag(t)) / 86_400_000);
  if (dager > 1) return t.toLocaleDateString("nb-NO", { day: "numeric", month: "short" });
  return `${dager === 1 ? "i går" : "i dag"} kl. ${klokke(t)}`;
}
