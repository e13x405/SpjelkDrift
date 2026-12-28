import { useSyncExternalStore } from "react";

const stor = "(min-width: 1024px)";
export const erStorSkjerm = () => window.matchMedia(stor).matches;

/** Er det plass til panelet ved siden av kartet? Følger med når vinduet endrer størrelse. */
export const useStorSkjerm = () =>
  useSyncExternalStore((endret) => {
    const m = window.matchMedia(stor);
    m.addEventListener("change", endret);
    return () => m.removeEventListener("change", endret);
  }, erStorSkjerm);
