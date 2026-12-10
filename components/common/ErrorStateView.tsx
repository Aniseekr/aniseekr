import { memo } from 'react';
import { StyleSheet, View, ViewStyle } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Radius, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useT } from '../../libs/i18n';
import { ThemedButton, ThemedText, withAlpha } from '../themed';

interface ErrorStateViewProps {
  title?: string;
  message?: string;
  onRetry?: () => void;
  retryLabel?: string;
  style?: ViewStyle;
  variant?: 'inline' | 'fullscreen';
}

function ErrorStateViewComponent({
  title,
  message,
  onRetry,
  retryLabel,
  style,
  variant = 'inline',
}: ErrorStateViewProps) {
  const { theme } = useTheme();
  const t = useT();
  const resolvedTitle = title ?? t('common.error');
  const resolvedMessage = message ?? t('commonUi.pleaseTryAgainInA');

  return (
    <View style={[styles.container, variant === 'fullscreen' && styles.fullscreen, style]}>
      <View
        style={[
          styles.iconCircle,
          { backgroundColor: withAlpha(theme.status.error, 0.12) },
        ]}>
        <MaterialIcons name="error-outline" size={32} color={theme.status.error} />
      </View>
      <ThemedText variant="headlineSmall" style={styles.title}>
        {resolvedTitle}
      </ThemedText>
      <ThemedText variant="bodyMedium" tone="secondary" style={styles.message}>
        {resolvedMessage}
      </ThemedText>
      {onRetry ? (
        <ThemedButton
          label={retryLabel ?? t('commonUi.tryAgain')}
          onPress={onRetry}
          haptic="warning"
          size="md"
          style={styles.button}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.lg,
    gap: Spacing.sm,
  },
  fullscreen: {
    flex: 1,
  },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.xs,
  },
  title: {
    textAlign: 'center',
  },
  message: {
    textAlign: 'center',
    maxWidth: 320,
  },
  button: {
    marginTop: Spacing.md,
  },
});

export const ErrorStateView = memo(ErrorStateViewComponent);
