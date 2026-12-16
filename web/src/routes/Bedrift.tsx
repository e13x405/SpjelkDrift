// Bedriftens opplysninger og logo (står på avtalene), og vilkårsmaler for avtaler.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lonnsarter } from "./timer/Lonnsarter";
import { useRef, useState, type FormEvent } from "react";
import { colors } from "@spjelkdrift/theme";
import { Ikon } from "../ikoner";
import { api } from "../lib/api";
import { krev } from "../lib/drift";
import {
  forslagQuery,
  lagreMal,
  lagreProfil,
  lastOppLogo,
  logoQuery,
  malerQuery,
  profilQuery,
  slettLogo,
  slettMal,
  type Profil,
  type Vilkarsmal,
} from "../lib/avtaler";
import { orgQuery } from "../lib/queries";
import { appRoute } from "../router";
import { Card, Empty, ErrorText, Field, PageHeader, PrimaryButton, SecondaryButton, TextArea, TextButton } from "../ui";
import { bekreft } from "../lib/bekreft";

export function Bedrift() {
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const profil = useQuery(profilQuery);
  const admin = org.data?.role === "administrator";
  const sesongdrift = org.data?.modules.some((m) => m.module === "sesongdrift" && m.enabled);

  return (
    <div className="max-w-3xl space-y-5">
      <PageHeader over="Innstillinger" title="Bedriften" />
      <p className="text-muted">Navnet, opplysningene og logoen står øverst på avtalene dere sender til kundene.</p>
      <ErrorText>{profil.error?.message}</ErrorText>
      {profil.data && (
        <>
          <Opplysninger profil={profil.data} admin={admin} />
          <Logo profil={profil.data} admin={admin} />
        </>
      )}
      {sesongdrift && <Maler />}
      {org.data && <Timepris admin={admin} />}
      {org.data && <Lonnsarter admin={admin} />}
      {admin && <Eksport navn={org.data?.name ?? "bedriften"} />}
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

function Maler() {
  const queryClient = useQueryClient();
  const maler = useQuery(malerQuery);
  const forslag = useQuery(forslagQuery);
  const [redigerer, setRedigerer] = useState<Vilkarsmal | { name: string; body: string } | null>(null);
  const oppdater = () => queryClient.invalidateQueries({ queryKey: malerQuery.queryKey });
  const slett = useMutation({ mutationFn: slettMal, onSuccess: oppdater });

  return (
    <Card>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Vilkårsmaler for avtaler</h2>
        {!redigerer && (
          <div className="flex flex-wrap">
            {forslag.data?.map((f) => (
              <TextButton key={f.name} onClick={() => setRedigerer({ name: f.name, body: f.body })}>
                Start fra «{f.name}»
              </TextButton>
            ))}
            <TextButton onClick={() => setRedigerer({ name: "", body: "" })}>
              <Ikon navn="pluss" />
              Ny mal
            </TextButton>
          </div>
        )}
      </div>
      <p className="mb-3 text-sm text-muted">
        Vilkår som tidspunkt for brøyting, snøhøyde og betaling. «Bruk mal» i en avtale kopierer teksten inn, så endringer her
        påvirker ikke avtaler som allerede er laget.
      </p>
      {redigerer ? (
        <MalEditor mal={redigerer} ferdig={() => setRedigerer(null)} />
      ) : maler.data?.length ? (
        <ul className="divide-y divide-line">
          {maler.data.map((m) => (
            <li key={m.id} className="flex items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{m.name}</div>
                <div className="truncate text-sm text-muted">{m.body.split("\n")[0]}</div>
              </div>
              <TextButton onClick={() => setRedigerer(m)}>Endre</TextButton>
              <button
                type="button"
                aria-label={`Slett ${m.name}`}
                title="Slett"
                disabled={slett.isPending}
                onClick={async () => (await bekreft({ tekst: `Slette malen «${m.name}»?`, ja: "Slett" })) && slett.mutate(m.id)}
                className="grid size-12 place-items-center rounded-control text-muted hover:bg-raised disabled:opacity-30"
              >
                <Ikon navn="slett" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        maler.isSuccess && <Empty>Ingen maler ennå. Start fra forslaget, eller lagre vilkårene fra en avtale som mal.</Empty>
      )}
      <ErrorText>{maler.error?.message ?? slett.error?.message}</ErrorText>
    </Card>
  );
}

function MalEditor({ mal, ferdig }: { mal: Vilkarsmal | { name: string; body: string }; ferdig: () => void }) {
  const queryClient = useQueryClient();
  const [navn, setNavn] = useState(mal.name);
  const [tekst, setTekst] = useState(mal.body);
  const lagre = useMutation({
    mutationFn: () => lagreMal("id" in mal ? mal.id : null, { name: navn.trim(), body: tekst }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: malerQuery.queryKey });
      ferdig();
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        lagre.mutate();
      }}
      className="space-y-3"
    >
      <Field label="Navn på malen" value={navn} onChange={(e) => setNavn(e.target.value)} required autoFocus />
      <TextArea label="Vilkår" value={tekst} onChange={(e) => setTekst(e.target.value)} rows={14} />
      <VilkarHjelp />
      <ErrorText>{lagre.error?.message}</ErrorText>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={!navn.trim() || !tekst.trim() || lagre.isPending} className="sm:w-auto">
          Lagre mal
        </PrimaryButton>
        <SecondaryButton onClick={ferdig}>Avbryt</SecondaryButton>
      </div>
    </form>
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
      const a = document.createElement("a");
      a.href = URL.createObjectURL(data as Blob);
      a.download = `${navn} - alle data ${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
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

export function VilkarHjelp() {
  return (
    <p className="text-xs text-muted">
      Skill avsnitt med en tom linje. En kort første linje uten punktum blir overskrift, og linjer som starter med «- » blir
      punkter.
    </p>
  );
}
