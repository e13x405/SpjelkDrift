// Traktoren sett rett ovenfra, med plog foran eller strøer bak. Tegnet med fronten mot høyre rundt punktet 0,0.
import { memo } from "react";
import Svg, { Circle, G, Path, Rect } from "react-native-svg";
import { useTheme } from "../lib/theme";

type Redskap = "plog" | "stroer";

/** Mønsteret i dekket: korte skråstreker på hver side av midten. */
const monster = (x: number, y: number, l: number, b: number) =>
  Array.from({ length: Math.floor(l / 5) - 1 }, (_, i) => `M${x + 5 + i * 5} ${y + 1.5}l-2 ${b / 2 - 2.5}M${x + 3 + i * 5} ${y + b / 2 + 1}l2 ${b / 2 - 2.5}`).join("");
/** Bakhjul og framhjul: x, y, lengde og bredde. */
const HJUL = [[-37, -35, 42, 14], [-37, 21, 42, 14], [37, -26, 27, 10], [37, 16, 27, 10]] as const;

/** `str` er punkter per enhet i tegningen, der traktoren er omtrent 200 lang. `opp` snur fronten oppover. */
export const Traktor = memo(function Traktor({ redskap, str, opp }: { redskap: Redskap; str: number; opp?: boolean }) {
  const { scene: s } = useTheme();
  const plog = redskap === "plog";
  return (
    <Svg width={(opp ? 100 : 200) * str} height={(opp ? 200 : 100) * str} viewBox={opp ? "-50 -100 100 200" : "-100 -50 200 100"}>
      <G transform={opp ? "rotate(-90)" : undefined}>
        <Path d={`M-20 0H${plog ? -39 : -52}`} stroke={s.ramme} strokeWidth={7} />
        {!plog && (
          <>
            <Rect x={-88} y={-25} width={40} height={50} rx={4} fill={s.kasse} />
            <Rect x={-84} y={-21} width={32} height={42} rx={2} fill={s.grus} />
            <Path d="M-84 -7H-52M-84 7H-52" stroke={s.kasse} strokeWidth={2} />
            <Rect x={-92} y={-5} width={6} height={10} rx={2} fill={s.ramme} />
          </>
        )}
        <Path d="M-15 -25V25M50 -19V19" stroke={s.ramme} strokeWidth={6} />
        {HJUL.map(([x, y, l, b]) => (
          <G key={`${x}${y}`}>
            <Rect x={x} y={y} width={l} height={b} rx={b * 0.32} fill={s.dekk} />
            <Path d={monster(x, y, l, b)} stroke={s.monster} strokeWidth={1.5} />
          </G>
        ))}
        {/* Panseret, med lys og skygge på hver side, og eksosrøret. */}
        <Path d="M10 -12L66 -9Q73 -8 73 0T66 9L10 12Z" fill={s.lakk} />
        <Path d="M10 -12L66 -9Q70 -8.5 72 -5L10 -6.5Z" fill={s.lakkLys} />
        <Path d="M10 6.5L72 5Q70 8.5 66 9L10 12Z" fill={s.lakkSkygge} />
        <Path d="M34 -3.5H56M34 0H56M34 3.5H56" stroke={s.lakkStrek} strokeWidth={1.5} strokeLinecap="round" />
        <Circle cx={22} cy={-10.5} r={3} fill={s.ramme} />
        <Circle cx={22} cy={-10.5} r={1.4} fill={s.dekk} />
        {/* Skjermene og førerhuset. */}
        <Path d="M-34 -25H-6Q0 -25 1 -18H-34ZM-34 25H-6Q0 25 1 18H-34Z" fill={s.lakkSkygge} />
        <Path d="M-31 -17H12Q18 -16 19 -10V10Q18 16 12 17H-31Q-34 17 -34 13V-13Q-34 -17 -31 -17Z" fill={s.glass} />
        <Rect x={-31} y={-15} width={40} height={30} rx={5} fill={s.tak} />
        <Rect x={-25} y={-10} width={25} height={20} rx={3} fill={s.takFelt} />
        <Path d="M12 -13V13" stroke={s.rute} strokeWidth={3} strokeLinecap="round" />
        <Path d="M9 -13.5v4M9 9.5v4M-31 -13.5v3M-31 10.5v3" stroke={s.lykt} strokeWidth={3} />
        <Path d="M14 -17l4 -5M14 17l4 5" stroke={s.glass} strokeWidth={2.5} />
        <Rect x={16} y={-26} width={3} height={6} rx={1} fill={s.glass} />
        <Rect x={16} y={20} width={3} height={6} rx={1} fill={s.glass} />
        <Circle cx={-27} cy={0} r={3.4} fill={s.varsel} />
        {plog && (
          <>
            <Path d="M72 -6L88 -9M72 6L86 9M84 -15V15" stroke={s.ramme} strokeWidth={4} strokeLinecap="round" />
            <Path d="M94 -47Q86 -2 80 47L87 48Q93 0 101 -46Z" fill={s.plog} />
            <Path d="M99 -46.5Q91 -1 85.5 47.5L88.5 48Q95 0 102.5 -46Z" fill={s.plogSkygge} />
            <Path d="M90 -23l7 1M86.5 1l7 1M83 25l7 1" stroke={s.plogFeste} strokeWidth={2} />
          </>
        )}
      </G>
    </Svg>
  );
});
