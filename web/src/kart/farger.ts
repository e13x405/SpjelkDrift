// Kartlagene trenger farger som tekst. De hentes fra designtokenene, aldri hardkodet.
import { colors, type Palette } from "@spjelkdrift/theme";

export function kartfarger(): Palette {
  const tema = document.documentElement.dataset.theme;
  const mork = tema ? tema === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  return mork ? colors.dark : colors.light;
}
