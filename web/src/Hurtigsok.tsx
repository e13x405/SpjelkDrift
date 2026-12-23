// Hurtigsøk: Ctrl+K (⌘K på Mac) eller / åpner ett søkefelt for handlinger («Ny oppgave»), sider, oppgaver, avvik, steder, kunder og ruter.
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Ikon, type IkonNavn } from "./ikoner";
import { useApper, useRolle } from "./lib/apper";
import { kunderQuery, ruterQuery, stederQuery } from "./lib/drift";
import { avvikQuery, oppgaverQuery } from "./lib/kjerne";
import { passer } from "./Velger";

export interface Side {
  til: string;
  navn: string;
  ikon: IkonNavn;
}

interface Treff {
  id: string;
  navn: string;
  detalj?: string;
  ikon: IkonNavn;
  til: string;
  params?: Record<string, string>;
  search?: Record<string, string>;
}

export function Hurtigsok({ sider, sesongdrift, apen, setApen }: { sider: Side[]; sesongdrift: boolean; apen: boolean; setApen: (v: boolean) => void }) {
  useEffect(() => {
    const tast = (e: globalThis.KeyboardEvent) => {
      const iFelt = (e.target as HTMLElement).closest("input, textarea, select, [contenteditable=true]");
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !iFelt)) {
        e.preventDefault();
        setApen(true);
      }
    };
    window.addEventListener("keydown", tast);
    return () => window.removeEventListener("keydown", tast);
  }, [setApen]);

  if (!apen) return null;
  return <Dialog sider={sider} sesongdrift={sesongdrift} lukk={() => setApen(false)} />;
}

function Dialog({ sider, sesongdrift, lukk }: { sider: Side[]; sesongdrift: boolean; lukk: () => void }) {
  const navigate = useNavigate();
  const { bygg } = useApper();
  const { leder } = useRolle();
  const [sok, setSok] = useState("");
  const [aktiv, setAktiv] = useState(0);
  const listeRef = useRef<HTMLUListElement>(null);
  const steder = useQuery({ ...stederQuery, enabled: sesongdrift });
  const kunder = useQuery({ ...kunderQuery, enabled: sesongdrift && leder });
  const ruter = useQuery({ ...ruterQuery, enabled: sesongdrift });
  const oppgaver = useQuery({ ...oppgaverQuery(), enabled: bygg });
  const avvik = useQuery({ ...avvikQuery(), enabled: bygg });

  const handlinger = useMemo<Treff[]>(
    () => [
      ...(bygg
        ? [
            { id: "ny-oppgave", navn: "Ny oppgave", detalj: "Handling", ikon: "pluss" as const, til: "/oppgaver", search: { id: "ny" } },
            { id: "nytt-avvik", navn: "Meld avvik", detalj: "Handling", ikon: "pluss" as const, til: "/avvik", search: { id: "nytt" } },
          ]
        : []),
      ...(sider.some((s) => s.til === "/hms")
        ? [{ id: "ny-hendelse", navn: "Meld HMS-hendelse", detalj: "Handling", ikon: "pluss" as const, til: "/hms", search: { id: "ny" } }]
        : []),
      ...(sesongdrift && leder
        ? [
            { id: "nytt-sted", navn: "Nytt sted", detalj: "Handling", ikon: "pluss" as const, til: "/steder/$id", params: { id: "ny" } },
            { id: "ny-kunde", navn: "Ny kunde", detalj: "Handling", ikon: "pluss" as const, til: "/kunder/$id", params: { id: "ny" } },
            { id: "ny-rute", navn: "Ny rute", detalj: "Handling", ikon: "pluss" as const, til: "/ruter/$id", params: { id: "ny" } },
          ]
        : []),
    ],
    [sesongdrift, sider, bygg, leder],
  );
  const alle = useMemo<Treff[]>(
    () => [
      ...handlinger,
      ...sider.map((s) => ({ id: s.til, navn: s.navn, ikon: s.ikon, til: s.til, detalj: "Side" })),
      ...(steder.data ?? []).filter((s) => !s.archived).map((s) => ({ id: s.id, navn: s.name, detalj: [s.customer_name, s.address].filter(Boolean).join(" · ") || "Sted", ikon: "punkt" as const, til: "/steder/$id", params: { id: s.id } })),
      ...(kunder.data ?? []).filter((k) => !k.archived).map((k) => ({ id: k.id, navn: k.name, detalj: [k.customer_number && `kundenr. ${k.customer_number}`, k.address].filter(Boolean).join(" · ") || "Kunde", ikon: "kunder" as const, til: "/kunder/$id", params: { id: k.id } })),
      ...(oppgaver.data ?? []).map((o) => ({ id: o.id, navn: o.title, detalj: ["Oppgave", o.site_name, o.assigned_name].filter(Boolean).join(" · "), ikon: "oppgave" as const, til: "/oppgaver", search: { id: o.id } })),
      ...(avvik.data ?? []).map((a) => ({ id: a.id, navn: a.title, detalj: ["Avvik", a.site_name].filter(Boolean).join(" · "), ikon: "avvik" as const, til: "/avvik", search: { id: a.id } })),
      ...(ruter.data ?? []).filter((r) => !r.archived).map((r) => ({ id: r.id, navn: r.name, detalj: `Rute · ${r.site_ids.length} steder`, ikon: "rute" as const, til: "/ruter", search: { rute: r.id } })),
    ],
    [handlinger, sider, steder.data, kunder.data, ruter.data, oppgaver.data, avvik.data],
  );
  const treff = useMemo(
    () => (sok.trim() ? alle.filter((t) => passer(t, sok)) : [...handlinger.slice(0, 2), ...sider.map((s) => ({ id: s.til, navn: s.navn, ikon: s.ikon, til: s.til, detalj: "Side" }))]).slice(0, 30),
    [alle, sok, sider, handlinger],
  );

  const ga = (t: Treff | undefined) => {
    if (!t) return;
    lukk();
    navigate({ to: t.til, params: t.params, search: t.search } as never);
  };

  useEffect(() => {
    listeRef.current?.querySelector(`[data-i="${aktiv}"]`)?.scrollIntoView({ block: "nearest" });
  }, [aktiv]);

  const tast = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setAktiv((a) => Math.min(a + 1, treff.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setAktiv((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      ga(treff[aktiv]);
    } else if (e.key === "Escape") {
      lukk();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 pt-[10vh]" onClick={lukk}>
      <div role="dialog" aria-label="Hurtigsøk" className="w-full max-w-xl overflow-hidden rounded-card bg-bg" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line px-4">
          <Ikon navn="sok" className="text-muted" />
          <input
            autoFocus
            value={sok}
            onChange={(e) => {
              setSok(e.target.value);
              setAktiv(0);
            }}
            onKeyDown={tast}
            placeholder={bygg ? "Søk etter oppgave, avvik, sted, kunde eller side" : "Søk etter sted, kunde, rute eller side"}
            aria-label="Søk"
            className="h-14 min-w-0 flex-1 bg-transparent text-lg outline-none"
          />
          <kbd className="rounded border border-line px-1.5 text-xs text-muted">Esc</kbd>
        </div>
        <ul ref={listeRef} className="max-h-[60vh] overflow-y-auto p-2">
          {treff.map((t, i) => (
            <li key={t.til + t.id}>
              <button
                data-i={i}
                onMouseMove={() => setAktiv(i)}
                onClick={() => ga(t)}
                className={"flex min-h-12 w-full items-center gap-3 rounded-control px-3 py-2 text-left " + (i === aktiv ? "bg-surface" : "")}
              >
                <Ikon navn={t.ikon} className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{t.navn}</span>
                  {t.detalj && <span className="block truncate text-sm text-muted">{t.detalj}</span>}
                </span>
              </button>
            </li>
          ))}
          {treff.length === 0 && <li className="px-3 py-6 text-center text-muted">Ingen treff.</li>}
        </ul>
        <div className="border-t border-line px-4 py-2 text-xs text-muted">↑↓ for å velge, Enter for å åpne. På listesidene lager N noe nytt, og Esc lukker ruta til høyre.</div>
      </div>
    </div>
  );
}
