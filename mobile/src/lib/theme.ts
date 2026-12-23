import { colors, mobil, size } from "@spjelkdrift/theme";
import { useColorScheme } from "react-native";

// Appen har samme farger som web, men iOS-grå bunn med hvite kort (nesten svart med grå kort i mørkt),
// rundere hjørner og fargede ikonfliser. Følger telefonens lys/mørk-innstilling.
const palett = {
  light: { ...colors.light, ...mobil.light },
  dark: { ...colors.dark, ...mobil.dark },
};

/** Traktoren, snøen og veien i tegningene der jobben velges. */
const scener = {
  light: { ...mobil.scene.light, ...mobil.scene.traktor },
  dark: { ...mobil.scene.dark, ...mobil.scene.traktor },
};

export function useTheme() {
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  return { scheme, c: palett[scheme], flis: mobil.flis, scene: scener[scheme], radius: mobil.radius, size } as const;
}

/** Streker og kanter oppå flyfoto. Bildet er like mørkt i lys og mørk modus, så fargene er de samme i begge. */
export const paaFoto = { ok: palett.dark.ok, kant: palett.light.surface, under: palett.dark.bg + "80" };
