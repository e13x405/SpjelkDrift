// Hurtigtaster på listesidene: N lager nytt, Esc lukker ruta til høyre. Virker ikke mens man skriver i et felt eller har en dialog åpen.
import { useEffect, useRef } from "react";

/** Med `aktiv` = false tas tasten ikke, så andre kan bruke den (f.eks. Esc i ruteeditoren). */
export function useSnarvei(tast: string, handling: () => void, aktiv = true) {
  const ref = useRef(handling);
  useEffect(() => {
    ref.current = handling;
  });
  useEffect(() => {
    if (!aktiv) return;
    const ved = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== tast || e.metaKey || e.ctrlKey || e.altKey) return;
      const mal = e.target as HTMLElement;
      if (mal.closest("input, textarea, select, [contenteditable=true], dialog, [role=dialog]")) return;
      if (document.querySelector("dialog[open], [role=dialog]")) return;
      e.preventDefault();
      ref.current();
    };
    window.addEventListener("keydown", ved);
    return () => window.removeEventListener("keydown", ved);
  }, [tast, aktiv]);
}
