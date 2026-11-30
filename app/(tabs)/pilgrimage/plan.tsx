import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Alert, FlatList, Linking, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { PlanDayMap } from '../../../components/pilgrimage/plan/PlanDayMap';
import { PlanStopRow } from '../../../components/pilgrimage/plan/PlanStopRow';
import { hasValidGeo } from '../../../components/pilgrimage/detail/_helpers';
import {
  ThemedBottomSheet,
  ThemedButton,
  ThemedIconButton,
  ThemedText,
} from '../../../components/themed';
import {
  bottomPad,
  Radius,
  Size,
  Spacing,
  TabBar,
  Typography,
} from '../../../constants/DesignSystem';
import { useTheme } from '../../../context/ThemeContext';
import { useT } from '../../../libs/i18n';
import type { MapMarker } from '../../../libs/services/pilgrimage/map-engine/types';
import { buildMultiStopDirectionsUrl } from '../../../libs/services/pilgrimage/pilgrimage-navigation';
import {
  activatePlanDay,
  addPlanDay,
  estimatePlanLeg,
  MAX_PLAN_DAY_NAME_LENGTH,
  MAX_PLAN_DAYS,
  movePlanStop,
  optimizePlanDay,
  removePlanDay,
  renamePlanDay,
  reorderPlanStop,
  type PilgrimagePlan,
  type PlanDay,
  type PlanGeo,
} from '../../../libs/services/pilgrimage/plan-state';
import {
  loadPlanSync,
  removePlannedStop,
  updatePlan,
} from '../../../libs/services/pilgrimage/plan-storage';

type PlanMenu =
  { kind: 'day' | 'deleteDay' | 'directions' } | { kind: 'stop' | 'move'; spotId: string };

export default function PilgrimagePlanner() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const t = useT();
  const { theme } = useTheme();
  const [{ plan, intents }, setSnapshot] = useState(loadPlanSync);
  const [menu, setMenu] = useState<PlanMenu | null>(null);
  const [dayName, setDayName] = useState<string | null>(null);
  const activeDay = plan.days.find((day) => day.id === plan.activeDayId) ?? plan.days[0];
  const labelDay = (day: PlanDay, index: number) =>
    day.name || t('pilgrimage.planner.day', { number: index + 1 });
  const edit = (change: (current: PilgrimagePlan) => PilgrimagePlan) =>
    setSnapshot(updatePlan(change));

  useFocusEffect(
    useCallback(() => {
      setSnapshot(loadPlanSync());
    }, [])
  );

  const { coordinates, legs } = useMemo(() => {
    const coordinates = new Map<string, PlanGeo>();
    const legs = new Map<string, ReturnType<typeof estimatePlanLeg>>();
    let previous: PlanGeo | undefined;
    for (const spotId of activeDay.stops) {
      const intent = intents[spotId];
      const geo = intent?.meta?.geo;
      if (
        !geo ||
        intent.legacy ||
        !hasValidGeo(geo) ||
        Math.abs(geo[0]) > 90 ||
        Math.abs(geo[1]) > 180
      )
        continue;
      coordinates.set(spotId, geo);
      if (previous) legs.set(spotId, estimatePlanLeg(previous, geo));
      previous = geo;
    }
    return { coordinates, legs };
  }, [activeDay.stops, intents]);
  const markers = useMemo<MapMarker[]>(
    () =>
      activeDay.stops.flatMap((id, index) => {
        const geo = coordinates.get(id);
        if (!geo) return [];
        const name = intents[id]?.meta?.spotName || t('pilgrimage.planner.unknownStop');
        return [
          {
            id,
            lat: geo[0],
            lng: geo[1],
            title: `${index + 1}. ${name}`,
            kind: 'spot',
            color: theme.accent,
            markerMode: 'bubble',
          },
        ];
      }),
    [activeDay.stops, coordinates, intents, t, theme.accent]
  );
  const directions = buildMultiStopDirectionsUrl([...coordinates.values()], 'google');

  const explore = () => router.navigate({ pathname: '/pilgrimage', params: { view: 'map' } });
  const openDirections = (url: string) => {
    void Linking.openURL(url).catch(() => {
      Alert.alert(t('pilgrimage.planner.directionsUnavailable'), undefined, [
        { text: t('common.ok') },
      ]);
    });
  };
  const changeDay = (dayId: string) => {
    setDayName(null);
    edit((current) => activatePlanDay(current, dayId));
  };

  const header = (
    <View style={styles.header}>
      <PlanDayMap key={activeDay.id} dayId={activeDay.id} markers={markers} />
      <View style={styles.row}>
        <ThemedText variant="titleLarge" weight="700" style={styles.fill}>
          {labelDay(activeDay, plan.days.indexOf(activeDay))}
        </ThemedText>
        <ThemedIconButton
          accessibilityLabel={t('pilgrimage.planner.dayOptions')}
          icon={(color) => <Ionicons name="ellipsis-horizontal" size={22} color={color} />}
          onPress={() => setMenu({ kind: 'day' })}
        />
      </View>
      {dayName !== null ? (
        <View style={styles.rename}>
          <TextInput
            accessibilityLabel={t('pilgrimage.planner.renameDay')}
            value={dayName}
            maxLength={MAX_PLAN_DAY_NAME_LENGTH}
            onChangeText={setDayName}
            placeholder={labelDay(activeDay, plan.days.indexOf(activeDay))}
            placeholderTextColor={theme.text.tertiary}
            style={[styles.input, { color: theme.text.primary, borderColor: theme.glassBorder }]}
          />
          <View style={styles.row}>
            <ThemedButton
              variant="ghost"
              label={t('common.cancel')}
              onPress={() => setDayName(null)}
            />
            <ThemedButton
              label={t('common.save')}
              onPress={() => {
                edit((current) => renamePlanDay(current, activeDay.id, dayName));
                setDayName(null);
              }}
            />
          </View>
        </View>
      ) : null}
      {coordinates.size > 0 ? (
        <View style={styles.toolbar}>
          {coordinates.size > 2 ? (
            <ThemedButton
              variant="secondary"
              label={t('pilgrimage.planner.optimize')}
              onPress={() => {
                edit((current) => optimizePlanDay(current, activeDay.id, coordinates));
              }}
            />
          ) : null}
          <ThemedButton
            variant="secondary"
            label={t('pilgrimage.trip.openInMaps')}
            onPress={() => {
              if (directions.length === 1) openDirections(directions[0]);
              else setMenu({ kind: 'directions' });
            }}
          />
        </View>
      ) : null}
    </View>
  );

  return (
    <SafeAreaView
      edges={['top']}
      style={[styles.root, { backgroundColor: theme.background.primary }]}>
      <View style={styles.topBar}>
        <ThemedIconButton
          accessibilityLabel={t('common.back')}
          icon={(color) => <Ionicons name="arrow-back" size={22} color={color} />}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/pilgrimage'))}
        />
        <ThemedText variant="titleLarge" weight="700" style={styles.fill}>
          {t('pilgrimage.planner.title')}
        </ThemedText>
        <ThemedIconButton
          accessibilityLabel={t('pilgrimage.planner.explore')}
          icon={(color) => <Ionicons name="map-outline" size={22} color={color} />}
          onPress={explore}
        />
      </View>
      <View style={styles.days}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.dayChips}>
          {plan.days.map((day, index) => (
            <ThemedButton
              key={day.id}
              label={labelDay(day, index)}
              variant={day.id === activeDay.id ? 'primary' : 'secondary'}
              haptic="selection"
              onPress={() => changeDay(day.id)}
            />
          ))}
        </ScrollView>
        <ThemedIconButton
          accessibilityLabel={t('pilgrimage.planner.addDay')}
          icon={(color) => <Ionicons name="add" size={22} color={color} />}
          disabled={plan.days.length >= MAX_PLAN_DAYS}
          onPress={() => {
            setDayName(null);
            edit((current) => addPlanDay(current, `day-${Date.now()}`));
          }}
        />
      </View>
      <FlatList
        data={activeDay.stops}
        keyExtractor={(id) => id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.list, { paddingBottom: bottomPad(insets) + TabBar.height }]}
        ListHeaderComponent={header}
        ListEmptyComponent={
          <View style={styles.empty}>
            <ThemedText tone="secondary">{t('pilgrimage.planner.emptyDay')}</ThemedText>
            <ThemedButton
              label={t('pilgrimage.planner.explore')}
              variant="secondary"
              onPress={explore}
            />
          </View>
        }
        renderItem={({ item, index }) => (
          <PlanStopRow
            index={index}
            count={activeDay.stops.length}
            meta={intents[item]?.meta}
            located={coordinates.has(item)}
            leg={legs.get(item)}
            onReorder={(direction) =>
              edit((current) => reorderPlanStop(current, activeDay.id, item, direction))
            }
            onOptions={() => setMenu({ kind: 'stop', spotId: item })}
          />
        )}
      />
      <ThemedBottomSheet visible={menu !== null} onClose={() => setMenu(null)} disableDrag>
        {menu?.kind === 'day' ? (
          <View style={styles.menu}>
            <ThemedButton
              variant="secondary"
              label={t('pilgrimage.planner.renameDay')}
              onPress={() => {
                setDayName(activeDay.name);
                setMenu(null);
              }}
            />
            <ThemedButton
              variant="destructive"
              label={t('pilgrimage.planner.deleteDay')}
              disabled={plan.days.length === 1}
              onPress={() => setMenu({ kind: 'deleteDay' })}
            />
          </View>
        ) : null}
        {menu?.kind === 'deleteDay' ? (
          <View style={styles.menu}>
            <ThemedText variant="titleMedium" weight="700">
              {t('pilgrimage.planner.deleteDay')}
            </ThemedText>
            <ThemedText variant="bodyMedium" tone="secondary">
              {t('pilgrimage.planner.deleteDayBody')}
            </ThemedText>
            <ThemedButton
              variant="destructive"
              label={t('common.delete')}
              onPress={() => {
                edit((current) => removePlanDay(current, activeDay.id));
                setMenu(null);
              }}
            />
            <ThemedButton
              variant="ghost"
              label={t('common.cancel')}
              onPress={() => setMenu(null)}
            />
          </View>
        ) : null}
        {menu?.kind === 'stop' ? (
          <View style={styles.menu}>
            <ThemedButton
              variant="secondary"
              label={t('pilgrimage.planner.moveToDay')}
              disabled={plan.days.length === 1}
              onPress={() => setMenu({ kind: 'move', spotId: menu.spotId })}
            />
            {intents[menu.spotId]?.meta?.workKey && coordinates.has(menu.spotId) ? (
              <ThemedButton
                variant="secondary"
                label={t('pilgrimage.planner.workTrip')}
                onPress={() => {
                  const animeId = intents[menu.spotId].meta?.workKey;
                  if (!animeId) return;
                  setMenu(null);
                  router.push({ pathname: '/pilgrimage/trip/[animeId]', params: { animeId } });
                }}
              />
            ) : null}
            <ThemedButton
              variant="destructive"
              label={t('pilgrimage.planner.removeStop')}
              onPress={() => {
                setSnapshot(removePlannedStop(menu.spotId));
                setMenu(null);
              }}
            />
          </View>
        ) : null}
        {menu?.kind === 'move' ? (
          <ScrollView style={styles.menuScroll} contentContainerStyle={styles.menu}>
            {plan.days.map((day, index) =>
              day.id === activeDay.id ? null : (
                <ThemedButton
                  key={day.id}
                  variant="secondary"
                  label={labelDay(day, index)}
                  onPress={() => {
                    edit((current) => movePlanStop(current, menu.spotId, day.id));
                    setMenu(null);
                  }}
                />
              )
            )}
          </ScrollView>
        ) : null}
        {menu?.kind === 'directions' ? (
          <ScrollView style={styles.menuScroll} contentContainerStyle={styles.menu}>
            {directions.map((url, index) => (
              <ThemedButton
                key={url}
                variant="secondary"
                label={t('pilgrimage.planner.routeSegment', { number: index + 1 })}
                onPress={() => openDirections(url)}
              />
            ))}
          </ScrollView>
        ) : null}
      </ThemedBottomSheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.screenPadding,
    paddingVertical: Spacing.sm,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  fill: { flex: 1 },
  days: {
    flexDirection: 'row',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.screenPadding,
    paddingBottom: Spacing.md,
  },
  dayChips: { alignItems: 'center', gap: Spacing.xs },
  list: { paddingHorizontal: Spacing.screenPadding },
  header: { gap: Spacing.sm },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  empty: { alignItems: 'flex-start', gap: Spacing.sm, paddingTop: Spacing.sm },
  rename: { gap: Spacing.sm },
  input: {
    ...Typography.bodyMedium,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: Radius.sm,
    minHeight: Size.minTouchTarget,
    paddingHorizontal: Spacing.sm,
  },
  menu: { gap: Spacing.sm, paddingTop: Spacing.sm },
  menuScroll: { maxHeight: 320 },
});
