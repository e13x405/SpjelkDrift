// Bedriften: opplysninger og logo (står på avtalene), funksjoner (moduler), timer og lønn, avtalevilkår, data, endringslogg og support.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lonnsarter } from "./timer/Lonnsarter";
import { useRef, useState, type FormEvent } from "react";
import { colors } from "@spjelkdrift/theme";
import { Ikon } from "../ikoner";
import { api } from "../lib/api";
import { krev } from "../lib/drift";
import {
  lagreProfil,
  lastOppLogo,
  logoQuery,
  profilQuery,
  slettLogo,
  type Profil,
} from "../lib/avtaler";
import { orgQuery } from "../lib/queries";
import { appRoute } from "../router";
import { Card, ErrorText, Field, PageHeader, PrimaryButton, SecondaryButton, TextButton } from "../ui";
import { bekreft } from "../lib/bekreft";
import { lagreFil } from "../lib/nedlasting";
import { Deler, useDel, type Del } from "./Deler";
import { Endringslogg } from "./Endringslogg";
import { Kundemelding } from "./Kundemelding";
import { ModuleSettings } from "./ModuleSettings";
import { SupportSettings } from "./SupportSettings";

export function Bedrift() {
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const profil = useQuery(profilQuery);
  const admin = org.data?.role === "administrator";

  const deler: Del[] = [
    { id: "opplysninger", navn: "Opplysninger", hjelp: "Navn, logo og kontaktinfo på avtalene" },
    ...(admin ? [{ id: "funksjoner", navn: "Funksjoner", hjelp: "Slå moduler av og på" }] : []),
    ...(org.data?.modules.some((m) => m.module === "sesongdrift" && m.enabled) ? [{ id: "kundemelding", navn: "Melding til kunden", hjelp: "Når stedet er ferdig" }] : []),
    ...(org.data?.modules.some((m) => m.module === "timer" && m.enabled) ? [{ id: "timer", navn: "Timer og lønn", hjelp: "Timepris, lønnsarter og arbeidsdag" }] : []),
    ...(admin ? [{ id: "data", navn: "Data", hjelp: "Last ned alt dere har lagt inn" }] : []),
    { id: "endringslogg", navn: "Endringslogg", hjelp: "Hvem gjorde hva og når" },
    ...(admin ? [{ id: "support", navn: "Support", hjelp: "La SpjelkDrift hjelpe til" }] : []),
  ];
  const [valgt, velg] = useDel(deler);

  return (
    <div className="space-y-6">
      <PageHeader over="Innstillinger" title={org.data?.name ?? "Bedriften"} />
      <Deler deler={deler} valgt={valgt} onVelg={velg}>
        {valgt === "opplysninger" && (
          <>
            <ErrorText>{profil.error?.message}</ErrorText>
            {profil.data && (
              <>
                <Opplysninger profil={profil.data} admin={admin} />
                <Logo profil={profil.data} admin={admin} />
              </>
            )}
          </>
        )}
        {valgt === "funksjoner" && <ModuleSettings />}
        {valgt === "kundemelding" && <Kundemelding admin={admin} />}
        {valgt === "timer" && org.data && (
          <>
            <Timepris admin={admin} />
            <Lonnsarter admin={admin} />
          </>
        )}
        {valgt === "data" && <Eksport navn={org.data?.name ?? "bedriften"} />}
        {valgt === "endringslogg" && <Endringslogg />}
        {valgt === "support" && <SupportSettings />}
      </Deler>
    </div>
  );
}

function Opplysninger({ profil, admin }: { profil: Profil; admin: boolean }) {
  const queryClient = useQueryClient();
  const lagre = useMutation({
    meta: { melding: "Opplysningene er lagret" },
    mutationFn: lagreProfil,
    onSuccess: (p) => queryClient.setQueryData(profilQuery.queryKey, p),
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const tekst = (n: string) => String(f.get(n) ?? "").trim() || null;
    lagre.mutate({
      name: String(f.get("name")).trim(),
      org_number: tekst("org_number"),
      address: tekst("address"),
      phone: tekst("phone"),
      email: tekst("email"),
    });
  }

  return (
    <Card>
      <h2 className="mb-3 text-lg font-semibold">Opplysninger</h2>
      <form onSubmit={onSubmit} className="space-y-4">
        <fieldset disabled={!admin} className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field label="Navn" name="name" defaultValue={profil.name} required />
          </div>
          <Field label="Organisasjonsnummer" name="org_number" inputMode="numeric" defaultValue={profil.org_number ?? ""} />
          <Field label="Telefon" name="phone" type="tel" defaultValue={profil.phone ?? ""} />
          <Field label="E-post" name="email" type="email" defaultValue={profil.email ?? ""} />
          <Field label="Adresse" name="address" defaultValue={profil.address ?? ""} />
        </fieldset>
        <ErrorText>{lagre.error?.message}</ErrorText>
        {admin ? (
          <div className="flex items-center gap-3">
            <PrimaryButton type="submit" disabled={lagre.isPending} className="sm:w-auto">
              {lagre.isPending ? "Lagrer …" : "Lagre"}
            </PrimaryButton>
          </div>
        ) : (
          <p className="text-sm text-muted">Bare administrator kan endre opplysningene.</p>
        )}
      </form>
    </Card>
  );
}

function Logo({ profil, admin }: { profil: Profil; admin: boolean }) {
  const queryClient = useQueryClient();
  const velger = useRef<HTMLInputElement>(null);
  // Ny versjon etter opplasting, så forhåndsvisningen hentes på nytt.
  const [versjon, setVersjon] = useState(() => String(Date.now()));
  const logo = useQuery({ ...logoQuery(versjon), enabled: !!profil.has_logo });
  const ferdig = (p: Profil | undefined) => {
    queryClient.setQueryData<Profil>(profilQuery.queryKey, (gml) => p ?? (gml ? { ...gml, has_logo: false } : gml));
    setVersjon(String(Date.now()));
  };
  const lastOpp = useMutation({ mutationFn: lastOppLogo, onSuccess: (p) => ferdig(p) });
  const fjern = useMutation({ mutationFn: slettLogo, onSuccess: () => ferdig(undefined) });

  return (
    <Card>
      <h2 className="mb-1 text-lg font-semibold">Logo</h2>
      <p className="mb-3 text-sm text-muted">Står øverst til venstre på avtalene. PNG, JPG eller SVG, maks 2 MB. Uten logo står bedriftsnavnet der.</p>
      <div className="flex flex-wrap items-center gap-4">
        {/* Lys bunn som på avtalen, også i mørkt tema. */}
        <div
          className="grid h-24 w-56 place-items-center rounded-control border border-line p-3"
          style={{ background: colors.light.surface, color: colors.light.text }}
        >
          {profil.has_logo && logo.data ? (
            <img src={logo.data} alt={`Logoen til ${profil.name}`} className="max-h-full max-w-full object-contain" />
          ) : (
            <span className="text-center font-semibold">{profil.name}</span>
          )}
        </div>
        {admin && (
          <div className="flex flex-wrap gap-2">
            <SecondaryButton onClick={() => velger.current?.click()} disabled={lastOpp.isPending}>
              <Ikon navn="pluss" />
              {lastOpp.isPending ? "Laster opp …" : profil.has_logo ? "Bytt logo" : "Last opp logo"}
            </SecondaryButton>
            {profil.has_logo && (
              <TextButton onClick={async () => (await bekreft({ tekst: "Fjerne logoen?", detalj: "Nye avtaler lages uten logo til du laster opp en ny.", ja: "Fjern" })) && fjern.mutate()} disabled={fjern.isPending}>
                Fjern
              </TextButton>
            )}
            <input
              ref={velger}
              type="file"
              accept="image/png,image/jpeg,image/svg+xml"
              className="hidden"
              onChange={(e) => {
                const fil = e.target.files?.[0];
                if (fil) lastOpp.mutate(fil);
                e.target.value = "";
              }}
            />
          </div>
        )}
      </div>
      <div className="mt-3">
        <ErrorText>{lastOpp.error?.message ?? fjern.error?.message}</ErrorText>
      </div>
    </Card>
  );
}

/** Intern timepris: brukes til arbeidskostnad i nøkkeltallene. Ikke det kundene faktureres. */
function Timepris({ admin }: { admin: boolean }) {
  const qc = useQueryClient();
  const pris = useQuery({ queryKey: ["timepris"], queryFn: () => krev(api.GET("/api/org/timepris")) });
  const [verdi, setVerdi] = useState<string | null>(null);
  const lagre = useMutation({
    meta: { melding: "Timeprisen er lagret" },
    mutationFn: (rate_ore: number | null) => krev(api.PUT("/api/org/timepris", { body: { rate_ore } })),
    onSuccess: (r) => {
      qc.setQueryData(["timepris"], r);
      setVerdi(null);
      void qc.invalidateQueries({ queryKey: ["nokkeltall"] });
    },
  });
  const lagret = pris.data?.rate_ore != null ? String(pris.data.rate_ore / 100).replace(".", ",") : "";
  const tekst = verdi ?? lagret;
  const tall = tekst.trim() ? Number(tekst.replace(/\s/g, "").replace(",", ".")) : null;
  const ugyldig = tall !== null && (!Number.isFinite(tall) || tall < 0 || tall > 100_000);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!ugyldig) lagre.mutate(tall === null ? null : Math.round(tall * 100));
  }

  return (
    <Card>
      <h2 className="mb-1 text-lg font-semibold">Intern timepris</h2>
      <p className="mb-3 text-sm text-muted">
        Hva en arbeidstime koster bedriften (lønn, sosiale kostnader og påslag). Brukes til arbeidskostnad i Nøkkeltall, ikke på fakturaen.
      </p>
      <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-3">
        <div className="w-48">
          <Field label="Kroner per time" inputMode="decimal" value={tekst} onChange={(e) => setVerdi(e.target.value)} disabled={!admin} placeholder="Ikke satt" />
        </div>
        {admin && (
          <PrimaryButton type="submit" className="sm:w-auto" disabled={ugyldig || verdi === null || lagre.isPending}>
            Lagre
          </PrimaryButton>
        )}
      </form>
      <ErrorText>{ugyldig ? "Skriv et tall mellom 0 og 100 000." : (pris.error?.message ?? lagre.error?.message)}</ErrorText>
      {!admin && <p className="mt-2 text-sm text-muted">Bare administrator kan endre timeprisen.</p>}
    </Card>
  );
}

/** Alle bedriftens data som én ZIP med CSV-filer. Henter med X-Org-Id, så ikke vanlig lenke. */
function Eksport({ navn }: { navn: string }) {
  const hent = useMutation({
    mutationFn: async () => {
      const { data, response } = await api.GET("/api/org/eksport", { parseAs: "blob" });
      if (!response.ok || !data) throw new Error(`Kunne ikke lage filen (${response.status})`);
      lagreFil(data as Blob, `${navn} - alle data ${new Date().toISOString().slice(0, 10)}.zip`);
    },
  });
  return (
    <Card>
      <h2 className="mb-1 text-lg font-semibold">Last ned alle data</h2>
      <p className="mb-3 text-sm text-muted">
        En ZIP-fil med regneark (CSV) av kunder, steder, oppgaver, avvik, timer og resten av det dere har lagt inn.
        Opplastede filer og rå GPS-spor er ikke med.
      </p>
      <SecondaryButton onClick={() => hent.mutate()} disabled={hent.isPending}>
        <Ikon navn="dokument" />
        {hent.isPending ? "Lager filen …" : "Last ned alle data"}
      </SecondaryButton>
      <ErrorText>{hent.error?.message}</ErrorText>
    </Card>
  );
}
