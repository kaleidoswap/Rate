// components/PressableScale.tsx
//
// A Pressable that springs down slightly while held — the subtle tactile press
// feel iOS uses on buttons/cards. Drop-in replacement for TouchableOpacity for
// tiles, cards and list rows. Respects system Reduce Motion.

import React from 'react';
import { Pressable, PressableProps, StyleProp, ViewStyle } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { motion } from '../theme';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

interface PressableScaleProps extends PressableProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Scale while pressed (default 0.96). */
  scaleTo?: number;
}

const SPRING = motion.springSnappy;

export const PressableScale: React.FC<PressableScaleProps> = ({
  children,
  style,
  scaleTo = 0.96,
  onPressIn,
  onPressOut,
  disabled,
  ...rest
}) => {
  const reduceMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      onPressIn={e => {
        if (!disabled && !reduceMotion) {
          scale.value = withSpring(scaleTo, SPRING);
        }
        onPressIn?.(e);
      }}
      onPressOut={e => {
        if (!reduceMotion) {
          scale.value = withSpring(1, SPRING);
        }
        onPressOut?.(e);
      }}
      style={Array.isArray(style) ? [...style, animatedStyle] : [style, animatedStyle]}
    >
      {children}
    </AnimatedPressable>
  );
};

export default PressableScale;
