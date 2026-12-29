import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../theme/ThemeProvider';
import { useSafeAppLanguage } from '../localization/useSafeAppLanguage';
import { feedback } from '../utils/feedback';
import { PressableScale } from './PressableScale';

interface ActionButtonsProps {
    onSend?: () => void;
    onReceive?: () => void;
    onSwap?: () => void;
}

type Tone = 'receive' | 'swap' | 'send';

// Order requested for Dashboard: Receive · Swap · Send.
const ACTION_ITEMS: Array<{
    key: string;
    label: string;
    icon: keyof typeof Ionicons.glyphMap;
    tone: Tone;
    action: keyof ActionButtonsProps;
}> = [
    { key: 'receive', label: 'Receive', icon: 'arrow-down', tone: 'receive', action: 'onReceive' },
    { key: 'swap', label: 'Swap', icon: 'swap-horizontal', tone: 'swap', action: 'onSwap' },
    { key: 'send', label: 'Send', icon: 'arrow-up', tone: 'send', action: 'onSend' },
];

function cardStyle(theme: ReturnType<typeof useAppTheme>, tone: Tone) {
    if (tone === 'receive') {
        return {
            surface: theme.colors.primary[500],
            border: theme.colors.primary[500],
            badgeBg: theme.colors.text.inverse + '22',
            glyph: theme.colors.text.inverse,
            label: theme.colors.text.inverse,
        };
    }
    if (tone === 'swap') {
        return {
            surface: theme.colors.surface.elevated,
            border: theme.colors.border.medium,
            badgeBg: theme.colors.primary[500] + '1F',
            glyph: theme.colors.primary[500],
            label: theme.colors.text.primary,
        };
    }
    return {
        surface: theme.colors.surface.elevated,
        border: theme.colors.border.medium,
        badgeBg: theme.colors.surface.tertiary,
        glyph: theme.colors.text.primary,
        label: theme.colors.text.primary,
    };
}

export const ActionButtons: React.FC<ActionButtonsProps> = (props) => {
    const theme = useAppTheme();
    const { t } = useSafeAppLanguage();
    const styles = useMemo(() => createStyles(theme), [theme]);
    return (
        <View style={styles.actionButtons}>
            {ACTION_ITEMS.map(item => {
                const style = cardStyle(theme, item.tone);
                const label = t(item.label);
                const handler = props[item.action];
                const disabled = !handler;
                return (
                    <PressableScale
                        key={item.key}
                        accessible
                        scaleTo={0.96}
                        disabled={disabled}
                        style={[
                            styles.actionPill,
                            {
                                backgroundColor: style.surface,
                                borderColor: style.border,
                                opacity: disabled ? 0.45 : 1,
                            },
                        ]}
                        onPress={() => {
                            if (disabled) return;
                            feedback.tap();
                            handler();
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={label}
                        accessibilityState={{ disabled }}
                    >
                        <View style={[styles.iconBadge, { backgroundColor: style.badgeBg }]}>
                            <Ionicons name={item.icon} size={18} color={style.glyph} />
                        </View>
                        <Text style={[styles.actionButtonText, { color: style.label }]} numberOfLines={1}>
                            {label}
                        </Text>
                    </PressableScale>
                );
            })}
        </View>
    );
};

const createStyles = (theme: ReturnType<typeof useAppTheme>) => StyleSheet.create({
    actionButtons: {
        flexDirection: 'row',
        gap: theme.spacing[2.5],
    },
    actionPill: {
        flex: 1,
        minHeight: 72,
        borderRadius: theme.borderRadius['2xl'],
        borderWidth: 1,
        paddingVertical: theme.spacing[3],
        paddingHorizontal: theme.spacing[2],
        alignItems: 'center',
        justifyContent: 'center',
        gap: theme.spacing[1.5],
        ...theme.shadows.sm,
    },
    iconBadge: {
        width: 34,
        height: 34,
        borderRadius: 17,
        alignItems: 'center',
        justifyContent: 'center',
    },
    actionButtonText: {
        fontSize: theme.typography.fontSize.xs,
        fontWeight: theme.typography.fontWeight.bold,
        letterSpacing: 0.2,
    },
});
