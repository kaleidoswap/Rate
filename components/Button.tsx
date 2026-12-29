import React, { useMemo } from 'react';
import {
  Text,
  StyleSheet,
  ViewStyle,
  TextStyle,
  ActivityIndicator,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useAppTheme } from '../theme/ThemeProvider';
import { feedback } from '../utils/feedback';
import { PressableScale } from './PressableScale';

type ButtonVariant =
  'primary' | 'secondary' | 'ghost' | 'success' | 'warning' | 'error';
type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps {
  title: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  style?: ViewStyle;
  textStyle?: TextStyle;
  disabled?: boolean;
  loading?: boolean;
  gradient?: boolean;
  icon?: React.ReactNode;
  fullWidth?: boolean;
}

export const Button: React.FC<ButtonProps> = ({
  title,
  onPress,
  variant = 'primary',
  size = 'md',
  style,
  textStyle,
  disabled = false,
  loading = false,
  gradient = false,
  icon,
  fullWidth = false,
}) => {
  const theme = useAppTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  const getButtonStyle = () => {
    const baseStyle = {
      ...styles.base,
      ...styles[size],
      ...(fullWidth && { width: '100%' as const }),
    };

    switch (variant) {
      case 'primary':
        return { ...baseStyle, ...styles.primary };
      case 'secondary':
        return { ...baseStyle, ...styles.secondary };
      case 'ghost':
        return { ...baseStyle, ...styles.ghost };
      case 'success':
        return { ...baseStyle, ...styles.success };
      case 'warning':
        return { ...baseStyle, ...styles.warning };
      case 'error':
        return { ...baseStyle, ...styles.error };
      default:
        return { ...baseStyle, ...styles.primary };
    }
  };

  const getTextStyle = () => {
    const baseTextStyle = styles.text;

    switch (variant) {
      case 'primary':
        return { ...baseTextStyle, color: theme.colors.text.inverse };
      case 'secondary':
        return { ...baseTextStyle, color: theme.colors.text.primary };
      case 'ghost':
        return { ...baseTextStyle, color: theme.colors.text.primary };
      case 'success':
        return { ...baseTextStyle, color: theme.colors.text.inverse };
      case 'warning':
        return { ...baseTextStyle, color: theme.colors.text.inverse };
      case 'error':
        return { ...baseTextStyle, color: theme.colors.text.inverse };
      default:
        return { ...baseTextStyle, color: theme.colors.text.inverse };
    }
  };

  const getGradientColors = (): [string, string] => {
    switch (variant) {
      case 'primary':
        return theme.colors.primary.gradient || [theme.colors.primary[500], theme.colors.primary[500]];
      case 'success':
        return theme.colors.success.gradient || [theme.colors.success[500], theme.colors.success[500]];
      case 'warning':
        return theme.colors.warning.gradient || [theme.colors.warning[500], theme.colors.warning[500]];
      case 'error':
        return theme.colors.error.gradient || [theme.colors.error[500], theme.colors.error[500]];
      default:
        return theme.colors.primary.gradient || [theme.colors.primary[500], theme.colors.primary[500]];
    }
  };

  const buttonStyle = getButtonStyle();
  const finalTextStyle = {
    ...getTextStyle(),
    ...(disabled ? styles.disabledText : null),
    ...textStyle,
  };
  const isInactive = disabled || loading;

  const handlePress = () => {
    if (isInactive) return;
    feedback?.tap?.();
    onPress();
  };

  const buttonContent = (
    <>
      {loading && (
        <ActivityIndicator
          testID="button-loading"
          size="small"
          color={
            variant === 'secondary' || variant === 'ghost'
              ? theme.colors.primary[500]
              : theme.colors.text.inverse
          }
        />
      )}
      {icon && !loading && <>{icon}</>}
      {!loading && <Text style={finalTextStyle}>{title}</Text>}
    </>
  );

  if (
    gradient &&
    (variant === 'primary' ||
      variant === 'success' ||
      variant === 'warning' ||
      variant === 'error')
  ) {
    return (
      <PressableScale
        testID="button-touchable"
        scaleTo={0.97}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ disabled: isInactive }}
        style={[disabled && styles.disabled, style]}
        onPress={handlePress}
        disabled={isInactive}
      >
        <LinearGradient
          colors={getGradientColors()}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={[
            styles.gradientInner,
            styles.base,
            styles[size],
            fullWidth && { width: '100%' as const },
          ]}
        >
          {buttonContent}
        </LinearGradient>
      </PressableScale>
    );
  }

  return (
    <PressableScale
      testID="button-touchable"
      scaleTo={0.97}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: isInactive }}
      style={[buttonStyle, disabled && styles.disabled, style]}
      onPress={handlePress}
      disabled={isInactive}
    >
      {buttonContent}
    </PressableScale>
  );
};

const createStyles = (theme: ReturnType<typeof useAppTheme>) =>
  StyleSheet.create({
    base: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: theme.spacing[2],
      borderRadius: theme.borderRadius.full,
      ...theme.shadows.sm,
    },

    sm: {
      paddingVertical: theme.spacing[2],
      paddingHorizontal: theme.spacing[4],
      minHeight: 44,
    },
    md: {
      paddingVertical: theme.spacing[3],
      paddingHorizontal: theme.spacing[5],
      minHeight: 50,
    },
    lg: {
      paddingVertical: theme.spacing[4],
      paddingHorizontal: theme.spacing[6],
      minHeight: 56,
    },

    primary: {
      backgroundColor: theme.colors.primary[500],
    },
    secondary: {
      backgroundColor: theme.colors.surface.elevated,
      borderWidth: 1,
      borderColor: theme.colors.border.light,
    },
    ghost: {
      backgroundColor: theme.colors.surface.secondary,
      borderWidth: 1,
      borderColor: theme.colors.border.light,
      shadowOpacity: 0,
      elevation: 0,
    },
    success: {
      backgroundColor: theme.colors.success[500],
    },
    warning: {
      backgroundColor: theme.colors.warning[500],
    },
    error: {
      backgroundColor: theme.colors.error[500],
    },

    disabled: {
      backgroundColor: theme.colors.surface.elevated,
      borderWidth: 1,
      borderColor: theme.colors.border.medium,
      opacity: 0.72,
    },
    disabledText: {
      color: theme.colors.text.secondary,
    },

    text: {
      fontSize: theme.typography.fontSize.base,
      fontWeight: theme.typography.fontWeight.semibold,
      textAlign: 'center',
    },

    gradientInner: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: theme.spacing[2],
      borderRadius: theme.borderRadius.full,
    },
  });
