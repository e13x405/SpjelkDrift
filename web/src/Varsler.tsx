// Varsler i appen: det samme som kom som push, så det som ble sveipet bort på telefonen kan leses her.
// Bjella viser antall uleste; ruta merker alt som lest når den åpnes.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Ikon } from "./ikoner";
import { api } from "./lib/api";
import { krev } from "./lib/drift";
import { useSnarvei } from "./lib/snarvei";

const varslerQuery = { queryKey: ["varsler"], queryFn: () => krev(api.GET("/api/varsler")), refetchInterval: 60_000, retry: false };

/** Mobilappens skjermer har andre adresser enn web. Ukjente åpner ingenting. */
function tilWeb(sti: string | null | undefined): { to: string; search?: Record<string, string> } | null {
  if (sti === "/apne-avvik") return { to: "/avvik" };
  if (sti === "/kunde") return { to: "/kundeside" };
  if (sti === "/godkjenn-timer") return { to: "/timer" };
  if (sti === "/oppgaver") return { to: "/oppgaver" };
  if (sti === "/ovelse") return { to: "/brannvern" };
  // Hjelp på ruta: turskjermen og kollegalisten finnes bare i mobilappen, men Hjem viser hvem som er ute.
  if (sti === "/tur" || sti === "/kolleger") return { to: "/" };
  // Sider som bare finnes på web, f.eks. /?web=/turlogg. Mobilappen åpner startsiden for dem.
  const web = sti?.match(/^\/\?web=(\/[a-z-]+(?:\/[0-9a-f-]+)?)$/)?.[1];
  if (web) return { to: web };
  const maskin = sti?.match(/^\/maskin\?id=([^&#]+)/)?.[1];
  if (maskin) return { to: "/maskiner", search: { id: maskin } };
  const m = sti?.match(/^\/([a-zæøå-]+)\/([^/?#]+)/);
  if (!m) return null;
  const [, skjerm, id] = m;
  if (skjerm === "oppgave") return { to: "/oppgaver", search: { id } };
  if (skjerm === "avvik") return { to: "/avvik", search: { id } };
  if (skjerm === "tur") return { to: "/turlogg", search: { id } };
  if (skjerm === "hendelse") return { to: "/hms", search: { id } };
  if (skjerm === "utkall") return { to: "/utkall", search: { id } };
  return null;
}

/** Kort merkelapp som sier hva varselet gjelder, ut fra hvor det fører. */
function gjelder(sti: string | null | undefined): string | null {
  const t = sti?.match(/^\/(?:\?web=\/)?([a-zæøå-]+)/)?.[1];
  const navn: Record<string, string> = {
    oppgave: "Oppgave",
    oppgaver: "Oppgaver",
    ovelse: "Brannvern",
    turlogg: "Turlogg",
    kunder: "Avtale",
    kolleger: "Tur",
    "apne-avvik": "Avvik",
    avvik: "Avvik",
    hendelse: "Hendelse",
    utkall: "Utkall",
    tur: "Tur",
    maskin: "Maskin",
    kunde: "Din side",
    "godkjenn-timer": "Timer",
  };
  return t ? (navn[t] ?? null) : null;
}

const naar = (iso: string) => {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 1) return "nå";
  if (min < 60) return `${min} min siden`;
  if (min < 24 * 60) return `${Math.round(min / 60)} t siden`;
  return new Date(iso).toLocaleDateString("nb-NO", { day: "numeric", month: "short" });
};

export function Varsler({ variant }: { variant: "topp" | "meny" }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const varsler = useQuery(varslerQuery);
  const [apen, setApen] = useState(false);
  const boks = useRef<HTMLDivElement>(null);
  // Ruta merker alt som lest når den åpnes, men de som var nye skal fortsatt synes mens den er åpen.
  const [nye, setNye] = useState<Set<string>>(new Set());
  const lest = useMutation({
    mutationFn: () => krev(api.POST("/api/varsler/lest", { body: {} })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["varsler"] }),
  });
  useSnarvei("escape", () => setApen(false), apen);
  useEffect(() => {
    if (!apen) return;
    const lukk = (e: MouseEvent) => boks.current && !boks.current.contains(e.target as Node) && setApen(false);
    document.addEventListener("mousedown", lukk);
    return () => document.removeEventListener("mousedown", lukk);
  }, [apen]);
  if (varsler.isError) return null;
  const uleste = varsler.data?.unread ?? 0;
  const apne = () => {
    setApen((a) => !a);
    if (!apen) setNye(new Set(varsler.data?.items.filter((v) => !v.read).map((v) => v.id)));
    if (!apen && uleste > 0) lest.mutate();
  };
  const merke = uleste > 0 && (
    <span className="tall absolute top-1.5 right-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-action px-1 text-xs font-semibold text-on-action">
      {uleste > 99 ? "99+" : uleste}
    </span>
  );

  return (
    <div ref={boks} className={variant === "meny" ? "relative mb-2" : "relative"}>
      {variant === "topp" ? (
        <button onClick={apne} aria-label={`Varsler${uleste ? `, ${uleste} uleste` : ""}`} aria-expanded={apen} className="relative grid h-12 w-12 place-items-center rounded-control hover:bg-raised">
          <Ikon navn="bjelle" />
          {merke}
        </button>
      ) : (
        <button onClick={apne} aria-expanded={apen} className="relative flex min-h-12 w-full items-center gap-3 rounded-control px-3 text-left text-[15px] text-muted hover:bg-surface hover:text-text">
          <Ikon navn="bjelle" />
          <span className="flex-1">Varsler</span>
          {uleste > 0 && (
            <span className="tall grid h-6 min-w-6 place-items-center rounded-full bg-action px-1.5 text-xs font-semibold text-on-action">{uleste > 99 ? "99+" : uleste}</span>
          )}
        </button>
      )}
      {apen && (
        <div
          role="dialog"
          aria-label="Varsler"
          className={
            // Fast plassert: menyen klipper alt som stikker ut, og på mobil er det ikke plass ved siden av knappen.
            "fixed z-50 max-h-[70vh] overflow-y-auto rounded-card border border-line bg-bg " +
            (variant === "topp" ? "top-14 right-2 left-2 sm:left-auto sm:w-96" : "top-4 left-62 w-96")
          }
        >
          <div className="border-b border-line px-4 py-3 font-semibold">Varsler</div>
          {varsler.data && varsler.data.items.length === 0 && <p className="px-4 py-6 text-center text-muted">Ingen varsler ennå.</p>}
          <ul className="divide-y divide-line">
            {varsler.data?.items.map((v) => {
              const mal = tilWeb(v.path);
              const ny = nye.has(v.id);
              const type = gjelder(v.path);
              return (
                <li key={v.id}>
                  <button
                    type="button"
                    disabled={!mal}
                    onClick={() => {
                      if (!mal) return;
                      setApen(false);
                      navigate({ to: mal.to as never, search: mal.search as never });
                    }}
                    className="flex w-full gap-3 px-4 py-3 text-left enabled:hover:bg-raised"
                  >
                    <span className={"mt-2 size-2 shrink-0 rounded-full " + (ny ? "bg-link" : "bg-transparent")} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className={(ny ? "font-semibold" : "font-medium") + " break-words"}>{v.title}</span>
                        <span className="shrink-0 text-xs text-muted">{naar(v.created_at)}</span>
                      </span>
                      <span className="block text-sm break-words text-muted">{v.body}</span>
                      {mal && (
                        <span className="mt-1 flex items-center gap-2 text-sm text-link">
                          {type && <span className="rounded-control bg-surface px-2 py-0.5 text-xs text-muted">{type}</span>}
                          Åpne ›
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
