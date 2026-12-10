import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { router } from 'expo-router';
import { Radius, Spacing, Typography } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { ThemedButton, readableTextOn } from '../themed';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { useSubscription } from '../../context/SubscriptionContext';
import {
  isPurchaseCancelled,
  type SubscriptionOfferingPackage,
} from '../../libs/services/subscription/subscription-service';
import { useT, type TranslationKey, type TranslationValues } from '../../libs/i18n';
import { trackClarityEvent } from '../../libs/services/analytics/clarity';
import { isCameraLookAvailable } from '../../modules/camera-look/src';

function unsupportedMessage(
  reason: ReturnType<typeof useSubscription>['unsupportedReason'],
  platform: Platform['OS'],
  t: (key: TranslationKey) => string
): string {
  switch (reason) {
    case 'billing-unavailable':
      return t(
        platform === 'android'
          ? 'subscription.billingUnavailableAndroid'
          : 'subscription.billingUnavailableIos'
      );
    case 'network':
      return t('subscription.networkUnavailable');
    case 'no-key':
      return t('subscription.noRevenueCatKey');
    case 'no-module':
    default:
      return t('subscription.noPurchasesModule');
  }
}

// What Pro unlocks, in pitch order: pilgrimage travel tools first, then style,
// then no ads. Only list what ships in this build. Each travel tool (film
// looks, offline trip pack, Pro export, batch album import) adds its own row
// above the style row when it lands, with its label under `subscription.*`.
const FEATURES: {
  icon: ComponentProps<typeof MaterialIcons>['name'];
  labelKey: TranslationKey;
  /** Hide the row on devices where the feature can't run (e.g. film looks on iOS). */
  available?: () => boolean;
}[] = [
  { icon: 'cloud-download', labelKey: 'subscription.offlineTripPack' },
  {
    icon: 'filter-vintage',
    labelKey: 'subscription.cameraLooks',
    available: isCameraLookAvailable,
  },
  { icon: 'photo-library', labelKey: 'subscription.batchImport' },
  { icon: 'hd', labelKey: 'subscription.proExport' },
  { icon: 'palette', labelKey: 'subscription.allPremiumThemes' },
  { icon: 'apps', labelKey: 'subscription.moreLayout' },
  { icon: 'insights', labelKey: 'subscription.trackingExtras' },
  { icon: 'block', labelKey: 'subscription.noAds' },
];

export interface PaywallSheetProps {
  visible: boolean;
  onClose: () => void;
}

export function PaywallSheet({ visible, onClose }: PaywallSheetProps) {
  const { theme } = useTheme();
  const t = useT();
  const subscription = useSubscription();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unlocked, setUnlocked] = useState(false);

  // A sheet, not a route, so the screen name alone would not show it was opened.
  useEffect(() => {
    if (visible) trackClarityEvent('paywall_shown');
  }, [visible]);

  const candidates = useMemo<SubscriptionOfferingPackage[]>(() => {
    const offerings = subscription.offerings;
    if (offerings.length === 0) return [];
    const primary = offerings[0];
    const list: SubscriptionOfferingPackage[] = [];
    if (primary.annual) list.push(primary.annual);
    if (primary.monthly) list.push(primary.monthly);
    if (primary.lifetime) list.push(primary.lifetime);
    if (list.length === 0) {
      list.push(...primary.availablePackages.slice(0, 3));
    }
    return list;
  }, [subscription.offerings]);

  const handlePurchase = async (pkg: SubscriptionOfferingPackage) => {
    setBusy(true);
    setError(null);
    try {
      const result = await subscription.purchase(pkg);
      if (result.isPro) {
        hapticsBridge.success();
        setUnlocked(true);
      } else {
        setError(t('subscription.purchaseIncomplete'));
      }
    } catch (e) {
      hapticsBridge.error();
      if (!isPurchaseCancelled(e)) {
        setError(e instanceof Error ? e.message : t('subscription.purchaseFailed'));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await subscription.restore();
      if (next.isPro) {
        hapticsBridge.success();
        setUnlocked(true);
      } else {
        setError(t('subscription.noActiveSubscription'));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t('commonUi.restoreFailed'));
    } finally {
      setBusy(false);
    }
  };

  // After a purchase or restore the sheet stays up as a receipt of what is now
  // unlocked, instead of vanishing and leaving the user to hunt for the change.
  if (unlocked) {
    const finish = () => {
      setUnlocked(false);
      onClose();
    };
    return (
      <Modal
        visible={visible}
        transparent
        animationType="slide"
        onRequestClose={finish}
        statusBarTranslucent>
        <View style={styles.backdrop}>
          <View
            style={[
              styles.sheet,
              { backgroundColor: theme.background.secondary, borderColor: theme.accent },
            ]}>
            <Text style={[styles.title, { color: theme.text.primary }]}>
              {t('subscription.unlockedTitle')}
            </Text>
            <View style={styles.features}>
              {FEATURES.filter((feature) => feature.available?.() ?? true).map((feature) => (
                <View key={feature.labelKey} style={styles.featureRow}>
                  <View style={[styles.featureIcon, { backgroundColor: theme.accent }]}>
                    <MaterialIcons name="check" size={18} color={readableTextOn(theme.accent)} />
                  </View>
                  <Text style={[styles.featureLabel, { color: theme.text.primary }]}>
                    {t(feature.labelKey)}
                  </Text>
                </View>
              ))}
            </View>
            <ThemedButton
              size="lg"
              fullWidth
              haptic="success"
              label={t('subscription.unlockedCta')}
              onPress={finish}
            />
          </View>
        </View>
      </Modal>
    );
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent>
      <View style={styles.backdrop}>
        <View
          style={[
            styles.sheet,
            { backgroundColor: theme.background.secondary, borderColor: theme.glassBorder },
          ]}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: theme.text.primary }]}>
                {t('subscription.aniseekrPro')}
              </Text>
              <Text style={[styles.subtitle, { color: theme.text.secondary }]}>
                {t('subscription.unlockTheFullToolkit')}
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={12}
              style={[
                styles.closeBtn,
                {
                  backgroundColor: theme.background.tertiary,
                  borderColor: theme.glassBorder,
                },
              ]}>
              <MaterialIcons name="close" size={18} color={theme.text.primary} />
            </Pressable>
          </View>

          <ScrollView style={{ maxHeight: 480 }}>
            {subscription.unsupported ? (
              <View style={[styles.warning, { borderColor: theme.glassBorder }]}>
                <Text style={[styles.warningText, { color: theme.text.secondary }]}>
                  {unsupportedMessage(subscription.unsupportedReason, Platform.OS, t)}
                </Text>
              </View>
            ) : null}

            {candidates.length === 0 && subscription.loading && !subscription.unsupported ? (
              <View style={styles.loading}>
                <ActivityIndicator color={theme.accent} />
                <Text style={[styles.loadingLabel, { color: theme.text.secondary }]}>
                  {t('subscription.loadingOfferings')}
                </Text>
              </View>
            ) : null}

            {candidates.length === 0 && !subscription.loading && !subscription.unsupported ? (
              <View style={styles.warning}>
                <Text style={[styles.warningText, { color: theme.text.secondary }]}>
                  {t('subscription.offeringsUnavailable')}
                </Text>
                <Pressable onPress={() => void subscription.refresh()}>
                  <Text style={[styles.restoreLabel, { color: theme.accent }]}>
                    {t('subscription.retry')}
                  </Text>
                </Pressable>
              </View>
            ) : null}

            {candidates.map((pkg) => (
              <Pressable
                key={pkg.identifier}
                onPress={() => handlePurchase(pkg)}
                disabled={busy}
                style={({ pressed }) => [
                  styles.packageRow,
                  {
                    backgroundColor: theme.background.tertiary,
                    borderColor: theme.glassBorder,
                    opacity: pressed || busy ? 0.85 : 1,
                  },
                ]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.packageTitle, { color: theme.text.primary }]}>
                    {labelForPackage(pkg, t)}
                  </Text>
                  {pkg.freeTrial ? (
                    <Text style={[styles.packageTrial, { color: theme.accent }]}>
                      {trialLine(pkg, t)}
                    </Text>
                  ) : null}
                  {pkg.product?.description ? (
                    <Text style={[styles.packageDescription, { color: theme.text.secondary }]}>
                      {pkg.product.description}
                    </Text>
                  ) : null}
                </View>
                {pkg.priceString ? (
                  <Text style={[styles.packagePrice, { color: theme.accent }]}>
                    {pkg.priceString}
                  </Text>
                ) : null}
              </Pressable>
            ))}

            {error ? <Text style={[styles.error, { color: theme.status.error }]}>{error}</Text> : null}

            {!subscription.unsupported ? (
              <Text style={[styles.disclosure, { color: theme.text.tertiary }]}>
                {candidates.some((pkg) => pkg.freeTrial)
                  ? `${t('subscription.trialDisclosure')}\n${t('subscription.renewalDisclosure')}`
                  : t('subscription.renewalDisclosure')}
              </Text>
            ) : null}

            {/* Plans come first so prices and the buy rows show without scrolling; the
                feature list still sits in the same scroll, right under them. */}
            <View style={[styles.features, { marginTop: Spacing.md }]}>
              {FEATURES.filter((feature) => feature.available?.() ?? true).map((feature) => (
                <View key={feature.labelKey} style={styles.featureRow}>
                  <View style={[styles.featureIcon, { backgroundColor: theme.accent + '24' }]}>
                    <MaterialIcons name={feature.icon} size={18} color={theme.accent} />
                  </View>
                  <Text style={[styles.featureLabel, { color: theme.text.primary }]}>
                    {t(feature.labelKey)}
                  </Text>
                </View>
              ))}
            </View>

            <Pressable
              onPress={handleRestore}
              disabled={busy}
              style={({ pressed }) => [styles.restore, { opacity: pressed ? 0.7 : 1 }]}>
              <Text style={[styles.restoreLabel, { color: theme.text.secondary }]}>
                {t('commonUi.restorePurchases')}
              </Text>
            </Pressable>

            <View style={styles.legalRow}>
              <Pressable
                onPress={() => {
                  hapticsBridge.tap();
                  onClose();
                  router.push('/(setting)/terms');
                }}
                hitSlop={8}
                accessibilityRole="link"
                accessibilityLabel={t('subscription.termsOfService')}>
                <Text style={[styles.legalLink, { color: theme.text.secondary }]}>
                  {t('subscription.termsOfService')}
                </Text>
              </Pressable>
              <Text style={[styles.legalSeparator, { color: theme.text.tertiary }]}>·</Text>
              <Pressable
                onPress={() => {
                  hapticsBridge.tap();
                  onClose();
                  router.push('/(setting)/privacy');
                }}
                hitSlop={8}
                accessibilityRole="link"
                accessibilityLabel={t('subscription.privacyPolicy')}>
                <Text style={[styles.legalLink, { color: theme.text.secondary }]}>
                  {t('subscription.privacyPolicy')}
                </Text>
              </Pressable>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function labelForPackage(
  pkg: SubscriptionOfferingPackage,
  t: (key: TranslationKey) => string
): string {
  switch (pkg.packageType) {
    case 'ANNUAL':
      return t('subscription.annual');
    case 'MONTHLY':
      return t('subscription.monthly');
    case 'LIFETIME':
      return t('subscription.lifetime');
    case 'WEEKLY':
      return t('subscription.weekly');
    default:
      // Product title is dynamic store data (RevenueCat) — not translatable.
      return pkg.product?.title ?? pkg.identifier;
  }
}

/** "7-day free trial, then $29.99/year" — what the store sheet will charge after. */
function trialLine(
  pkg: SubscriptionOfferingPackage,
  t: (key: TranslationKey, values?: TranslationValues) => string
): string {
  const trial = pkg.freeTrial!;
  const trialLabel =
    trial.unit === 'DAY' || trial.unit === 'WEEK'
      ? t('subscription.trialDays', { count: trial.count * (trial.unit === 'WEEK' ? 7 : 1) })
      : t('subscription.trialMonths', { count: trial.count * (trial.unit === 'YEAR' ? 12 : 1) });
  const key: TranslationKey =
    pkg.packageType === 'ANNUAL'
      ? 'subscription.trialThenPerYear'
      : pkg.packageType === 'MONTHLY'
        ? 'subscription.trialThenPerMonth'
        : 'subscription.trialThen';
  return t(key, { trial: trialLabel, price: pkg.priceString });
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  sheet: {
    borderTopLeftRadius: Radius.xl,
    borderTopRightRadius: Radius.xl,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.xl,
    borderWidth: 1,
    gap: Spacing.sm,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
    marginBottom: Spacing.sm,
  },
  title: {
    ...Typography.headlineMedium,
  },
  subtitle: {
    ...Typography.bodyMedium,
    marginTop: 4,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: Radius.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  features: {
    gap: Spacing.xs,
    marginBottom: Spacing.md,
  },
  featureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  featureIcon: {
    width: 32,
    height: 32,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  featureLabel: {
    ...Typography.titleMedium,
    flexShrink: 1,
  },
  packageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.card,
    borderWidth: 1,
    marginBottom: Spacing.xs,
  },
  packageTitle: {
    ...Typography.titleLarge,
  },
  packageTrial: {
    ...Typography.titleSmall,
    marginTop: 2,
  },
  packageDescription: {
    ...Typography.bodySmall,
    marginTop: 4,
  },
  packagePrice: {
    ...Typography.titleLarge,
    fontWeight: '700',
  },
  loading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing.md,
  },
  loadingLabel: {
    ...Typography.bodyMedium,
  },
  warning: {
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: Spacing.md,
    marginBottom: Spacing.sm,
  },
  warningText: {
    ...Typography.bodySmall,
  },
  error: {
    ...Typography.bodySmall,
    marginTop: Spacing.sm,
  },
  restore: {
    paddingVertical: Spacing.md,
    alignItems: 'center',
  },
  restoreLabel: {
    ...Typography.titleSmall,
  },
  disclosure: {
    ...Typography.captionSmall,
    lineHeight: 16,
    marginTop: Spacing.sm,
    paddingHorizontal: 2,
  },
  legalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing.xs,
    paddingBottom: Spacing.sm,
  },
  legalLink: {
    ...Typography.captionSmall,
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
  legalSeparator: {
    ...Typography.captionSmall,
  },
});
