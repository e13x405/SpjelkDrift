import { colors, radius, size } from "@spjelkdrift/theme";
import { useColorScheme } from "react-native";

// Følger telefonens lys/mørk-innstilling. Automatisk mørkt om kvelden kommer med designet.
export function useTheme() {
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  return { scheme, c: colors[scheme], radius, size } as const;
}
