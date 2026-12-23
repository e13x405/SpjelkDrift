// Siden kunden åpner fra meldingen om at stedet er ferdig, uten innlogging. Åpnes nesten alltid på telefon.
import type { Schemas } from "@spjelkdrift/api";
import { useQuery } from "@tanstack/react-query";
import { Ikon } from "../ikoner";
import { api } from "../lib/api";
import { krev } from "../lib/drift";
import { turRoute } from "../router";
import { SkjaerStrek } from "../Skjaer";
import { Badge, hovedKnappKlasse } from "../ui";

type Side = Schemas["VisitPage"];
type Status = Schemas["VisitPageStatus"];

const merke: Record<Status, { tekst: string; tone: "ok" | "warn" | "neutral" }> = {
  ferdig: { tekst: "Meldt ferdig", tone: "ok" },
  sjekkes: { tekst: "Sjekkes", tone: "warn" },
  hoppet_over: { tekst: "Ikke utført", tone: "neutral" },
  ikke_ferdig: { tekst: "Ikke meldt ferdig", tone: "neutral" },
};

const naar = (iso: string) => {
  const d = new Date(iso);
  const dato = d.toLocaleDateString("nb-NO", { day: "numeric", month: "long", timeZone: "Europe/Oslo" });
  const kl = d.toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Oslo" }).replace(":", ".");
  return `${dato} kl. ${kl}`;
};

function overskrift(d: Side) {
  const ferdige = d.sites.filter((s) => s.status === "ferdig").length;
  if (d.sites.length === 1) return ferdige ? `${d.sites[0].name} er meldt ferdig` : `${d.sites[0].name} er ikke meldt ferdig`;
  if (ferdige === d.sites.length) return ferdige === 2 ? "Begge stedene er meldt ferdig" : `Alle ${ferdige} stedene er meldt ferdig`;
  return `${ferdige} av ${d.sites.length} steder er meldt ferdig`;
}

export function TurMelding() {
  const { token } = turRoute.useParams();
  const side = useQuery({
    queryKey: ["delt-tur", token],
    queryFn: () => krev(api.GET("/api/delt/tur/{token}", { params: { path: { token } } })),
    retry: false,
  });
  return (
    <div className="min-h-full bg-bg">
      <meta name="robots" content="noindex" />
      <main className="mx-auto flex min-h-screen max-w-lg flex-col gap-5 px-4 pt-4 pb-6 sm:pb-10">
        <div className="-mx-4 sm:mx-0">
          <SkjaerStrek />
        </div>
        {side.isPending && <p className="text-muted">Henter …</p>}
        {side.isError && (
          <div className="space-y-3 rounded-card bg-surface p-5">
            <h1 className="text-2xl font-semibold">Lenken virker ikke</h1>
            <p className="text-muted">Lenker virker i 30 dager. Ta kontakt med bedriften som sendte den, hvis du trenger rapporten.</p>
          </div>
        )}
        {side.data && <TurInnhold d={side.data} rapport={`/api/delt/tur/${encodeURIComponent(token)}/rapport`} />}
        <footer className="mt-auto flex items-center justify-center gap-2.5 pt-6 text-sm text-muted">
          Sendt med
          <img src="/logo-lys.svg" alt="SpjelkDrift" className="h-7 dark:hidden" />
          <img src="/logo-mork.svg" alt="SpjelkDrift" className="hidden h-7 dark:block" />
        </footer>
      </main>
    </div>
  );
}

/** Innholdet på siden. Uten `rapport` er det en forhåndsvisning, og knappen gjør ingenting. */
export function TurInnhold({ d, rapport }: { d: Side; rapport?: string }) {
  const Tittel = rapport ? "h1" : "div";
  const knapp = (
    <>
      <Ikon navn="dokument" />
      Åpne turrapporten
    </>
  );
  return (
    <>
      <header className="space-y-1">
        <div className="text-sm break-words text-muted">
          {d.org_name} · {d.customer_name}
        </div>
        <Tittel className="text-3xl font-semibold break-words">{overskrift(d)}</Tittel>
        {d.ongoing && <p className="text-muted">Turen pågår fortsatt. Siden viser det som er meldt til nå.</p>}
      </header>

      <ul className="divide-y divide-line rounded-card bg-surface px-5">
        {d.sites.map((s, i) => (
          <li key={i} className="flex items-start justify-between gap-3 py-4">
            <div className="min-w-0">
              <div className="font-semibold break-words">{s.name}</div>
              {s.address && s.address !== s.name && <div className="text-sm break-words text-muted">{s.address}</div>}
              {s.done_at && <div className="text-sm text-muted">{naar(s.done_at)}</div>}
              {s.status === "sjekkes" && <div className="text-sm text-muted">Sjåføren har meldt det ferdig, men GPS-en så ikke bilen der.</div>}
            </div>
            <Badge tone={merke[s.status].tone}>{merke[s.status].tekst}</Badge>
          </li>
        ))}
      </ul>

      <div className="space-y-3">
        {rapport ? (
          <a href={rapport} target="_blank" rel="noopener" className={`${hovedKnappKlasse} w-full`}>
            {knapp}
          </a>
        ) : (
          <div className={`${hovedKnappKlasse} w-full`}>{knapp}</div>
        )}
        <p className="text-sm text-muted">Turrapporten (PDF) viser når bilen var på stedet, med kart. «Meldt ferdig» betyr at sjåføren har sagt at jobben er gjort.</p>
      </div>

      {(d.org_phone || d.org_email) && (
        <p>
          Stemmer det ikke?{" "}
          {d.org_phone ? (
            <a className="text-link underline" href={`tel:${d.org_phone.replace(/\s/g, "")}`}>
              Ring {d.org_phone}
            </a>
          ) : (
            <a className="text-link underline" href={`mailto:${d.org_email}`}>
              Skriv til {d.org_email}
            </a>
          )}
        </p>
      )}
    </>
  );
}
