// Strekikoner fra designet (24×24, strek 2). Fargen sendes inn fra temaet.
import Svg, { Circle, Path, Rect } from "react-native-svg";

export type IkonNavn = "lag" | "folg" | "avvik" | "stopp" | "hake" | "hopp" | "spill" | "hjem" | "liste" | "person" | "bjelle" | "pluss" | "neste" | "forrige";

export function Ikon({ navn, farge, str = 22 }: { navn: IkonNavn; farge: string; str?: number }) {
  const p = { stroke: farge, strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, fill: "none" };
  return (
    <Svg width={str} height={str} viewBox="0 0 24 24">
      {navn === "lag" && (
        <>
          <Path d="M12 3l9 5-9 5-9-5z" {...p} />
          <Path d="M3 13l9 5 9-5" {...p} />
        </>
      )}
      {navn === "folg" && (
        <>
          <Circle cx={12} cy={12} r={8} {...p} />
          <Path d="M12 2v4M12 18v4M2 12h4M18 12h4" {...p} />
        </>
      )}
      {navn === "avvik" && (
        <>
          <Path d="M12 3l10 18H2z" {...p} />
          <Path d="M12 10v4M12 17.5v.01" {...p} />
        </>
      )}
      {navn === "stopp" && <Rect x={6} y={6} width={12} height={12} rx={2} {...p} />}
      {navn === "hake" && <Path d="M5 12l5 5 9-10" {...p} />}
      {navn === "neste" && <Path d="M9 5l7 7-7 7" {...p} />}
      {navn === "forrige" && <Path d="M15 5l-7 7 7 7" {...p} />}
      {navn === "hopp" && <Path d="M5 6l7 6-7 6M13 6l7 6-7 6" {...p} />}
      {navn === "spill" && <Path d="M7 4l13 8-13 8z" {...p} />}
      {navn === "hjem" && <Path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" {...p} />}
      {navn === "liste" && <Path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" {...p} />}
      {navn === "person" && (
        <>
          <Circle cx={12} cy={8} r={4} {...p} />
          <Path d="M4 21c1-4 4-6 8-6s7 2 8 6" {...p} />
        </>
      )}
      {navn === "bjelle" && <Path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 21a2 2 0 0 0 4 0" {...p} />}
      {navn === "pluss" && <Path d="M12 5v14M5 12h14" {...p} />}
    </Svg>
  );
}
