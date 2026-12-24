// Kartlagene trenger farger som tekst. De hentes fra designtokenene, aldri hardkodet.
import { colors, type Palette } from "@spjelkdrift/theme";

export function erMork(): boolean {
  const tema = document.documentElement.dataset.theme;
  return tema ? tema === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export const kartfarger = (): Palette => (erMork() ? colors.dark : colors.light);
