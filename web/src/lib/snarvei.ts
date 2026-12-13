// Hurtigtaster på listesidene: N lager nytt, Esc lukker ruta til høyre. Virker ikke mens man skriver i et felt eller har en dialog åpen.
import { useEffect, useRef } from "react";

export function useSnarvei(tast: string, handling: () => void) {
  const ref = useRef(handling);
  useEffect(() => {
    ref.current = handling;
  });
  useEffect(() => {
    const ved = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== tast || e.metaKey || e.ctrlKey || e.altKey) return;
      const mal = e.target as HTMLElement;
      if (mal.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      if (document.querySelector("[role=dialog]")) return;
      e.preventDefault();
      ref.current();
    };
    window.addEventListener("keydown", ved);
    return () => window.removeEventListener("keydown", ved);
  }, [tast]);
}
