import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../theme/ThemeProvider';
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

// Keep the primary receive action prominent; secondary actions stay quiet.
function tileStyle(theme: ReturnType<typeof useAppTheme>, tone: Tone): { backgroundColor: string; glyph: string; border?: string } {
    switch (tone) {
        case 'receive':
            return { backgroundColor: theme.colors.primary[500], glyph: theme.colors.text.inverse };
        case 'send':
            return { backgroundColor: theme.colors.primary[50]!, glyph: theme.colors.primary[500], border: theme.colors.primary[100]! };
        case 'swap':
        default:
            return { backgroundColor: theme.colors.surface.tertiary, glyph: theme.colors.text.primary };
    }
}

export const ActionButtons: React.FC<ActionButtonsProps> = (props) => {
    const theme = useAppTheme();
    const styles = useMemo(() => createStyles(theme), [theme]);
    return (
        <View style={styles.actionButtons}>
            {ACTION_ITEMS.map(item => {
                const t = tileStyle(theme, item.tone);
                return (
                    <PressableScale
                        key={item.key}
                        style={styles.actionButton}
                        onPress={() => {
                            feedback.tap();
                            props[item.action]?.();
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={item.label}
                    >
                        <View
                            style={[
                                styles.actionButtonTile,
                                { backgroundColor: t.backgroundColor },
                                t.border ? { borderWidth: 1, borderColor: t.border } : null,
                            ]}
                        >
                            <Ionicons name={item.icon} size={22} color={t.glyph} />
                        </View>
                        <Text style={styles.actionButtonText}>{item.label}</Text>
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
        width: 48,
        height: 48,
        borderRadius: 24,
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
