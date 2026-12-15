// Hvem jeg er, i hvilken bedrift og hvilke moduler som er på. Brukes av fanene «Nå» og «Meg».
// Huskes på telefonen, så knappene stemmer også uten dekning.
import type { Schemas } from "@spjelkdrift/api";
import { useEffect, useState } from "react";
import { lesNokkel, skrivMellomlager } from "./lager";
import { api, useSession } from "./session";

export function useMeg() {
  const { orgId, setOrg, signOut } = useSession();
  const [me, setMe] = useState<Schemas["MeResponse"] | null>(null);
  const [org, setOrgData] = useState<Schemas["OrgResponse"] | null>(null);

  useEffect(() => {
    void lesNokkel<Schemas["MeResponse"]>("meg").then((m) => m && setMe((v) => v ?? m));
    api
      .GET("/api/me")
      .then(({ data, response }) => {
        if (response.status === 401) return signOut();
        if (!data) return;
        setMe(data);
        // Huskes så andre skjermer vet rollen uten dekning (f.eks. «Ny oppgave» for ledere).
        void skrivMellomlager("meg", data);
        const first = data.organizations[0]?.organization_id;
        if (!orgId && first) setOrg(first);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!orgId) return;
    void lesNokkel<Schemas["OrgResponse"]>("org").then((o) => o && o.id === orgId && setOrgData((v) => v ?? o));
    api
      .GET("/api/org", { params: { header: { "x-org-id": orgId } } })
      .then(({ data }) => {
        if (!data) return;
        setOrgData(data);
        void skrivMellomlager("org", data);
      })
      .catch(() => {});
  }, [orgId]);

  const rolle = me?.organizations.find((o) => o.organization_id === orgId)?.role;
  const modul = (m: string) => !!org?.modules.find((x) => x.module === m)?.enabled;
  const leder = rolle === "administrator" || rolle === "driftsleder";
  const sesong = org?.modules.find((m) => m.module === "sesongdrift");
  return {
    me,
    org,
    setOrgData,
    rolle,
    leder,
    modul,
    // Til organisasjon og rolle er hentet, vises tur-knappen (offline-start skal virke).
    kanKjore:
      !(sesong && !sesong.enabled) &&
      (!rolle || rolle === "administrator" || rolle === "driftsleder" || rolle === "feltarbeider" || rolle === "leverandor"),
    kanKalleUt: !!sesong?.enabled && leder,
  };
}
