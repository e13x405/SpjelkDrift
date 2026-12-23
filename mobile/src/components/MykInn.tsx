// Noe som dukker opp oppå skjermen (en beskjed, en liten meny) toner og glir inn på plass i stedet for å smette fram.
// Gi den en ny `key` når innholdet er et annet, så kommer det nye inn på samme måte.
import { useEffect, useRef, type ReactNode } from "react";
import { Animated, type StyleProp, type ViewStyle } from "react-native";

type Props = {
  /** Hvor mange punkter den starter unna, loddrett. Negativt er ovenfra. */
  fra?: number;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
};

export function MykInn({ fra = -10, style, children }: Props) {
  const inne = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(inne, { toValue: 1, bounciness: 0, speed: 20, useNativeDriver: true }).start();
  }, []);
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[style, { opacity: inne, transform: [{ translateY: inne.interpolate({ inputRange: [0, 1], outputRange: [fra, 0] }) }] }]}
    >
      {children}
    </Animated.View>
  );
}
