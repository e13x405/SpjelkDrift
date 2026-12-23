// Bunnarket glir til ny høyde når innholdet byttes (utkall, start, neste sted, spørsmål) i stedet for å hoppe.
// Det dras i `Skuff`, og da er det fingeren som bestemmer høyden. Derfor glir det bare når `nokkel` skifter.
import { useLayoutEffect, useRef, type ComponentRef, type ReactNode } from "react";
import { Animated, type StyleProp, View, type ViewStyle } from "react-native";

type Props = {
  /** Hva arket viser nå. */
  nokkel: string;
  style: StyleProp<ViewStyle>;
  children: ReactNode;
};

export function MyktArk({ nokkel, style, children }: Props) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const y = useRef(new Animated.Value(0)).current;
  const hoyde = useRef(0);
  const vist = useRef(nokkel);

  useLayoutEffect(() => {
    if (vist.current === nokkel) return;
    vist.current = nokkel;
    const for_ = hoyde.current;
    ref.current?.measure((_x, _y, _b, h) => {
      if (!for_ || !h || Math.abs(h - for_) < 2) return;
      y.setValue(h - for_);
      Animated.spring(y, { toValue: 0, bounciness: 0, speed: 14, overshootClamping: true, useNativeDriver: true }).start();
    });
  }, [nokkel]);

  return (
    <Animated.View ref={ref} pointerEvents="box-none" onLayout={(e) => (hoyde.current = e.nativeEvent.layout.height)} style={[style, { transform: [{ translateY: y }] }]}>
      {children}
    </Animated.View>
  );
}
