import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../theme/ThemeProvider';
import { useSafeAppLanguage } from '../localization/useSafeAppLanguage';
import { feedback } from '../utils/feedback';
import { PressableScale } from './PressableScale';

interface ActionButtonsProps {
    onSend: () => void;
    onReceive: () => void;
    onSwap: () => void;
}

type Tone = 'receive' | 'send' | 'swap';

const ACTION_ITEMS: Array<{
    key: string;
    label: string;
    icon: keyof typeof Ionicons.glyphMap;
    tone: Tone;
    action: keyof ActionButtonsProps;
}> = [
    { key: 'receive', label: 'Receive', icon: 'arrow-down', tone: 'receive', action: 'onReceive' },
    { key: 'send', label: 'Send', icon: 'arrow-up', tone: 'send', action: 'onSend' },
    { key: 'swap', label: 'Swap', icon: 'swap-horizontal', tone: 'swap', action: 'onSwap' },
];

// Primary Receive CTA stands out; Send & Swap share one coherent elevated surface.
function tileStyle(theme: ReturnType<typeof useAppTheme>, tone: Tone): { backgroundColor: string; glyph: string; border?: string } {
    if (tone === 'receive') {
        return { backgroundColor: theme.colors.primary[500], glyph: theme.colors.text.inverse };
    }
    return {
        backgroundColor: theme.colors.surface.elevated,
        glyph: theme.colors.text.primary,
        border: theme.colors.border.medium,
    };
}

export const ActionButtons: React.FC<ActionButtonsProps> = (props) => {
    const theme = useAppTheme();
    const { t } = useSafeAppLanguage();
    const styles = useMemo(() => createStyles(theme), [theme]);
    return (
        <View style={styles.actionButtons}>
            {ACTION_ITEMS.map(item => {
                const tile = tileStyle(theme, item.tone);
                const label = t(item.label);
                return (
                    <PressableScale
                        key={item.key}
                        style={styles.actionButton}
                        onPress={() => {
                            feedback.tap();
                            props[item.action]?.();
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={label}
                    >
                        <View
                            style={[
                                styles.actionButtonTile,
                                { backgroundColor: tile.backgroundColor },
                                tile.border ? { borderWidth: StyleSheet.hairlineWidth, borderColor: tile.border } : null,
                            ]}
                        >
                            <Ionicons name={item.icon} size={22} color={tile.glyph} />
                        </View>
                        <Text style={styles.actionButtonText}>{label}</Text>
                    </PressableScale>
                );
            })}
        </View>
    );
};

const createStyles = (theme: ReturnType<typeof useAppTheme>) => StyleSheet.create({
    // Footer inside the BalanceCard — no own card chrome (the card provides it).
    actionButtons: {
        flexDirection: 'row',
        justifyContent: 'space-around',
    },
    actionButton: {
        alignItems: 'center',
        flex: 1,
        gap: theme.spacing[1.5],
    },
    actionButtonTile: {
        width: 50,
        height: 50,
        borderRadius: theme.borderRadius.xl,
        justifyContent: 'center',
        alignItems: 'center',
    },
    actionButtonText: {
        fontSize: theme.typography.fontSize.xs,
        fontWeight: theme.typography.fontWeight.semibold,
        color: theme.colors.text.primary,
        letterSpacing: 0.2,
    },
});
