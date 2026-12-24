// Strekikoner fra designet (24×24, tynn strek som symbolene i iOS). Fargen sendes inn fra temaet.
import Svg, { Circle, Path, Rect } from "react-native-svg";

export type IkonNavn = "lag" | "folg" | "avvik" | "stopp" | "hake" | "hopp" | "spill" | "hjem" | "liste" | "person" | "bjelle" | "pluss" | "neste" | "forrige" | "klokke" | "sted" | "maskin" | "qr" | "flamme" | "megafon" | "kalender" | "sirkel" | "lås" | "kamera" | "lys" | "kjor" | "sok" | "dekning" | "svakDekning" | "ingenDekning" | "kum" | "fartshump" | "kant" | "sno" | "mer" | "kryss" | "ned" | "opp" | "telefon" | "stro";

/** `fylt` brukes på den valgte fanen (hjem og person), `tykk` når ikonet er så lite at en tynn strek blir borte. */
export function Ikon({ navn, farge, str = 22, fylt, tykk }: { navn: IkonNavn; farge: string; str?: number; fylt?: boolean; tykk?: boolean }) {
  const p = { stroke: farge, strokeWidth: tykk ? 3.5 : 1.75, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, fill: fylt ? farge : "none" };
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
      {navn === "dekning" && <Path d="M4 20v-3M9.3 20v-7M14.7 20v-11M20 20V4" {...p} strokeWidth={3} />}
      {navn === "svakDekning" && (
        <>
          <Path d="M4 20v-3M9.3 20v-7" {...p} strokeWidth={3} />
          <Path d="M14.7 20v-11M20 20V4" {...p} strokeWidth={3} opacity={0.25} />
        </>
      )}
      {navn === "ingenDekning" && <Path d="M4 20v-3M9.3 20v-5M14.7 20v-1M20 20V9M3 3l18 18" {...p} strokeWidth={2.5} />}
      {navn === "kum" && (
        <>
          <Circle cx={12} cy={12} r={9} {...p} />
          <Path d="M8 9.5h8M7.5 12h9M8 14.5h8" {...p} />
        </>
      )}
      {navn === "fartshump" && <Path d="M2 18h3c2.5-9 11.5-9 14 0h3" {...p} />}
      {navn === "kant" && <Path d="M3 8h9v8h9" {...p} />}
      {navn === "sno" && <Path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7M9 4l3 2 3-2M9 20l3-2 3 2" {...p} />}
      {navn === "kjor" && <Path d="M12 3l7 18-7-4-7 4z" {...p} />}
      {navn === "mer" && <Path d="M5 12h.01M12 12h.01M19 12h.01" {...p} strokeWidth={3.5} />}
      {navn === "kryss" && <Path d="M6 6l12 12M18 6L6 18" {...p} />}
      {navn === "ned" && <Path d="M6 9l6 6 6-6" {...p} />}
      {navn === "opp" && <Path d="M6 15l6-6 6 6" {...p} />}
      {navn === "telefon" && <Path d="M6.5 3.5h3l1.5 4.5-2 1.5a12 12 0 0 0 5.5 5.5l1.5-2 4.5 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.5 5.7a2 2 0 0 1 2-2.2z" {...p} />}
      {/* Strøkassen med grusen som faller ut. */}
      {navn === "stro" && (
        <>
          <Path d="M4 4h16l-4.5 8.5h-7z" {...p} />
          <Path d="M12 16.2v.01M8.2 17.2v.01M15.8 17.2v.01M5.4 20.4v.01M10 20.4v.01M14 20.4v.01M18.6 20.4v.01" {...p} strokeWidth={2.4} />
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
      {navn === "sok" && <Path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM16 16l4 4" {...p} />}
      {navn === "klokke" && (
        <>
          <Circle cx={12} cy={12} r={9} {...p} />
          <Path d="M12 7v5l3 2" {...p} />
        </>
      )}
      {navn === "sted" && (
        <>
          <Path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" {...p} />
          <Circle cx={12} cy={9.5} r={2.5} {...p} />
        </>
      )}
      {navn === "maskin" && (
        <>
          <Path d="M3 16V9h9v7M12 11h4l3 3v2h-7" {...p} />
          <Circle cx={7} cy={17.5} r={1.8} {...p} />
          <Circle cx={16.5} cy={17.5} r={1.8} {...p} />
        </>
      )}
      {navn === "qr" && <Path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2M14 18h2v2M18 18h2v2" {...p} />}
      {navn === "flamme" && <Path d="M12 21c-4 0-6-2.7-6-6 0-4 3-6 4-10 2 2 3 3.5 3 5.5 1-1 1.5-2 1.5-3 2 1.5 3.5 4 3.5 7.5 0 3.3-2 6-6 6z" {...p} />}
      {navn === "megafon" && <Path d="M4 10v4h3l7 4V6L7 10H4zM18 9a4 4 0 0 1 0 6" {...p} />}
      {navn === "kalender" && (
        <>
          <Rect x={4} y={5} width={16} height={15} rx={2} {...p} />
          <Path d="M4 10h16M9 3v4M15 3v4" {...p} />
        </>
      )}
      {navn === "sirkel" && <Circle cx={12} cy={12} r={8} {...p} />}
      {navn === "lys" && <Path d="M13 2L5 14h6l-1 8 9-13h-6z" {...p} />}
      {navn === "kamera" && (
        <>
          <Path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" {...p} />
          <Circle cx={12} cy={13} r={3.5} {...p} />
        </>
      )}
      {navn === "lås" && (
        <>
          <Rect x={5} y={11} width={14} height={10} rx={2} {...p} />
          <Path d="M8 11V8a4 4 0 0 1 8 0v3" {...p} />
        </>
      )}
    </Svg>
  );
}
