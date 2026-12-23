// Hvem jeg er, i hvilken bedrift og hvilke apper og moduler som er på. Brukes av fanene og skjermene under.
// Huskes på telefonen, så knappene stemmer også uten dekning, og hentes på nytt når appen hentes fram.
import type { Schemas } from "@spjelkdrift/api";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { lesNokkel, skrivMellomlager } from "./lager";
import { hentProfilbilder } from "./profilbilder";
import { abonner, lesTilstand, settTilstand } from "./megLager";
import { api, useSession } from "./session";

export function useMeg() {
  const { orgId, setOrg, signOut } = useSession();
  const { me, org: lagret } = useSyncExternalStore(abonner, lesTilstand, lesTilstand);
  // Aldri forrige bedrifts apper mens den nye hentes.
  const org = lagret && lagret.id === orgId ? lagret : null;

  const hent = useCallback(() => {
    api
      .GET("/api/me")
      .then(({ data, response }) => {
        if (response.status === 401) return signOut();
        if (!data) return;
        settTilstand({ me: data });
        // Huskes så andre skjermer vet rollen uten dekning (f.eks. «Ny oppgave» for ledere).
        void skrivMellomlager("meg", data);
        const first = data.organizations[0]?.organization_id;
        if (!orgId && first) setOrg(first);
      })
      .catch(() => {});
    if (!orgId) return;
    void hentProfilbilder();
    api
      .GET("/api/org", { params: { header: { "x-org-id": orgId } } })
      .then(({ data }) => {
        if (!data) return;
        settTilstand({ org: data });
        void skrivMellomlager("org", data);
      })
      .catch(() => {});
  }, [orgId]);

  useEffect(() => {
    void lesNokkel<Schemas["MeResponse"]>("meg").then((m) => m && !lesTilstand().me && settTilstand({ me: m }));
    void lesNokkel<Schemas["OrgResponse"]>("org").then(
      (o) => o && o.id === orgId && lesTilstand().org?.id !== orgId && settTilstand({ org: o }),
    );
    void lesNokkel<Record<string, string>>("profilbilder").then(
      (b) => b && Object.keys(lesTilstand().bilder).length === 0 && settTilstand({ bilder: b }),
    );
    hent();
    const sub = AppState.addEventListener("change", (s) => s === "active" && hent());
    return () => sub.remove();
  }, [hent]);

  const rolle = me?.organizations.find((o) => o.organization_id === orgId)?.role;
  // Før bedriften er lest vises ingenting ekstra, som på web.
  const modul = (m: string) => !!org?.modules.find((x) => x.module === m)?.enabled;
  const leder = rolle === "administrator" || rolle === "driftsleder";
  const sesong = org?.modules.find((m) => m.module === "sesongdrift");
  // Til organisasjon og rolle er hentet, vises tur-knappen (offline-start skal virke).
  const kanKjore =
    !(sesong && !sesong.enabled) &&
    (!rolle || rolle === "administrator" || rolle === "driftsleder" || rolle === "feltarbeider" || rolle === "leverandor");
  const ettKart = kanKjore && !modul("bygg");
  return {
    me,
    org,
    /** Henter bruker og bedrift på nytt, f.eks. etter at en app er slått av eller på på web. */
    hent,
    rolle,
    leder,
    modul,
    kanKjore,
    /** Bedriften har bare Brøyting: kartet er hele appen, uten faner og uten egen turskjerm. */
    ettKart,
    /** Skjermen turen vises på. */
    turskjerm: ettKart ? ("/" as const) : ("/tur" as const),
    kanKalleUt: !!sesong?.enabled && leder,
  };
}
