// Itinerary planner, Wanderlog-style: the active day's map stays pinned on top,
// every day is a section of one list below it, stops are long-press dragged
// (within or across days) and swiped left to remove. Tapping a stop flies the
// map to it; tapping a marker scrolls the list to its stop.

import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect, useRouter } from 'expo-router';
import { type ComponentProps, useCallback, useMemo, useRef, useState } from 'react';
import {
  Alert,
  type FlatList,
  Linking,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import ReorderableList, {
  type ReorderableListReorderEvent,
  reorderItems,
} from 'react-native-reorderable-list';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { hasValidGeo } from '../../../components/pilgrimage/detail/_helpers';
import { AgentProposalBanner } from '../../../components/assistant/AgentProposalBanner';
import { PlanDayHeader } from '../../../components/pilgrimage/plan/PlanDayHeader';
import { PlanDayMap } from '../../../components/pilgrimage/plan/PlanDayMap';
import { PLAN_DRAG_DELAY_MS, PlanStopRow } from '../../../components/pilgrimage/plan/PlanStopRow';
import {
  DropdownButton,
  type ActionMenuItem,
  ThemedButton,
  ThemedIconButton,
  ThemedText,
} from '../../../components/themed';
import {
  bottomPad,
  Radius,
  Spacing,
  TabBar,
} from '../../../constants/DesignSystem';
import { useTheme } from '../../../context/ThemeContext';
import { useT } from '../../../libs/i18n';
import type { MapMarker } from '../../../libs/services/pilgrimage/map-engine/types';
import { buildMultiStopDirectionsUrl } from '../../../libs/services/pilgrimage/pilgrimage-navigation';
import {
  activatePlanDay,
  addPlanDay,
  estimatePlanLeg,
  MAX_PLAN_DAYS,
  movePlanStop,
  optimizePlanDay,
  placePlanStop,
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
import type { SpotIntentMap } from '../../../libs/services/pilgrimage/spot-intents';

type PlanRow =
  | { kind: 'day'; key: string; dayId: string }
  | { kind: 'stop'; key: string; dayId: string; spotId: string; index: number }
  | { kind: 'empty'; key: string; dayId: string };

type Leg = ReturnType<typeof estimatePlanLeg>;

function stopGeo(intents: SpotIntentMap, spotId: string): PlanGeo | undefined {
  const intent = intents[spotId];
  const geo = intent?.meta?.geo;
  if (!geo || intent.legacy || !hasValidGeo(geo)) return undefined;
  if (Math.abs(geo[0]) > 90 || Math.abs(geo[1]) > 180) return undefined;
  return geo;
}

export default function PilgrimagePlanner() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const t = useT();
  const { theme } = useTheme();
  const [{ plan, intents }, setSnapshot] = useState(loadPlanSync);
  const [editingDayId, setEditingDayId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const listRef = useRef<FlatList<PlanRow>>(null);
  const activeDay = plan.days.find((day) => day.id === plan.activeDayId) ?? plan.days[0];
  const focusedId = selectedId && activeDay.stops.includes(selectedId) ? selectedId : null;
  const labelDay = useCallback(
    (day: PlanDay) =>
      day.name || t('pilgrimage.planner.day', { number: plan.days.indexOf(day) + 1 }),
    [plan.days, t]
  );
  const edit = useCallback(
    (change: (current: PilgrimagePlan) => PilgrimagePlan) => setSnapshot(updatePlan(change)),
    []
  );

  useFocusEffect(
    useCallback(() => {
      setSnapshot(loadPlanSync());
    }, [])
  );

  // Coordinates and legs for every day: legs connect consecutive located stops.
  const { coordinates, legs, travelByDay } = useMemo(() => {
    const coordinates = new Map<string, PlanGeo>();
    const legs = new Map<string, Leg>();
    const travelByDay = new Map<string, number>();
    for (const day of plan.days) {
      let previous: PlanGeo | undefined;
      let minutes = 0;
      for (const spotId of day.stops) {
        const geo = stopGeo(intents, spotId);
        if (!geo) continue;
        coordinates.set(spotId, geo);
        if (previous) {
          const leg = estimatePlanLeg(previous, geo);
          legs.set(spotId, leg);
          minutes += leg.estimatedMin;
        }
        previous = geo;
      }
      travelByDay.set(day.id, minutes);
    }
    return { coordinates, legs, travelByDay };
  }, [plan.days, intents]);

  const rows = useMemo<PlanRow[]>(
    () =>
      plan.days.flatMap((day): PlanRow[] => [
        { kind: 'day', key: `day:${day.id}`, dayId: day.id },
        ...(day.stops.length
          ? day.stops.map((spotId, index): PlanRow => ({
              kind: 'stop',
              key: `stop:${spotId}`,
              dayId: day.id,
              spotId,
              index,
            }))
          : [{ kind: 'empty', key: `empty:${day.id}`, dayId: day.id } as const]),
      ]),
    [plan.days]
  );

  const activeGeo = useMemo(
    () => activeDay.stops.flatMap((id) => (coordinates.has(id) ? [coordinates.get(id)!] : [])),
    [activeDay.stops, coordinates]
  );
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
            markerMode: 'dot',
          },
        ];
      }),
    [activeDay.stops, coordinates, intents, t, theme.accent]
  );

  const explore = () => router.push('/pilgrimage/map');
  const openDirections = (url: string) => {
    void Linking.openURL(url).catch(() => {
      Alert.alert(t('pilgrimage.planner.directionsUnavailable'), undefined, [
        { text: t('common.ok') },
      ]);
    });
  };
  const directionItems = (day: PlanDay): ActionMenuItem[] =>
    buildMultiStopDirectionsUrl(
      day.stops.flatMap((id) => (coordinates.has(id) ? [coordinates.get(id)!] : [])),
      'google'
    ).map((url, index) => ({
      key: url,
      label: t('pilgrimage.planner.routeSegment', { number: index + 1 }),
      icon: 'navigate-outline',
      onPress: () => openDirections(url),
    }));
  const dayMenu = (day: PlanDay): ActionMenuItem[] => [
    {
      key: 'rename',
      label: t('pilgrimage.planner.renameDay'),
      icon: 'pencil-outline',
      onPress: () => setEditingDayId(day.id),
    },
    {
      key: 'delete',
      label: t('pilgrimage.planner.deleteDay'),
      icon: 'trash-outline',
      destructive: true,
      // Its stops move to the neighbouring day, so nothing is lost.
      disabled: plan.days.length === 1,
      onPress: () => edit((current) => removePlanDay(current, day.id)),
    },
  ];
  const stopMenu = (spotId: string): ActionMenuItem[] => {
    const workKey = intents[spotId]?.meta?.workKey;
    const others = plan.days.filter((day) => !day.stops.includes(spotId));
    return [
      {
        key: 'move',
        label: t('pilgrimage.planner.moveToDay'),
        icon: 'calendar-outline',
        disabled: others.length === 0,
        items: others.map((day) => ({
          key: day.id,
          label: labelDay(day),
          icon: 'calendar-clear-outline',
          onPress: () =>
            edit((current) => activatePlanDay(movePlanStop(current, spotId, day.id), day.id)),
        })),
      },
      ...(workKey && coordinates.has(spotId)
        ? [
            {
              key: 'work',
              label: t('pilgrimage.planner.workTrip'),
              icon: 'map-outline' as const,
              onPress: () =>
                router.push({
                  pathname: '/pilgrimage/trip/[animeId]',
                  params: { animeId: workKey },
                }),
            },
          ]
        : []),
      {
        key: 'remove',
        label: t('pilgrimage.planner.removeStop'),
        icon: 'trash-outline',
        destructive: true,
        onPress: () => removeStop(spotId),
      },
    ];
  };

  const scrollToRow = (key: string) => {
    const index = rows.findIndex((row) => row.key === key);
    if (index >= 0) listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.1 });
  };
  const activateDay = useCallback(
    (dayId: string) => {
      setSelectedId(null);
      edit((current) => activatePlanDay(current, dayId));
    },
    [edit]
  );
  const selectStop = useCallback(
    (spotId: string) => {
      const day = plan.days.find((current) => current.stops.includes(spotId));
      if (day && day.id !== plan.activeDayId) edit((current) => activatePlanDay(current, day.id));
      setSelectedId((current) => (current === spotId ? null : spotId));
    },
    [edit, plan.activeDayId, plan.days]
  );
  const removeStop = useCallback((spotId: string) => {
    setSelectedId((current) => (current === spotId ? null : current));
    setSnapshot(removePlannedStop(spotId));
  }, []);
  const nudgeStop = useCallback(
    (spotId: string, direction: -1 | 1) => {
      const day = plan.days.find((current) => current.stops.includes(spotId));
      if (day) edit((current) => reorderPlanStop(current, day.id, spotId, direction));
    },
    [edit, plan.days]
  );

  // A dropped stop belongs to the nearest day header above it, at the
  // position counted in stops (the empty-day placeholder doesn't count).
  const onReorder = ({ from, to }: ReorderableListReorderEvent) => {
    const next = reorderItems(rows, from, to);
    const moved = next[to];
    if (moved?.kind !== 'stop') return;
    let dayId = plan.days[0].id;
    let index = 0;
    for (let k = to - 1; k >= 0; k -= 1) {
      const row = next[k];
      if (row.kind === 'day') {
        dayId = row.dayId;
        break;
      }
      if (row.kind === 'stop') index += 1;
    }
    edit((current) => activatePlanDay(placePlanStop(current, moved.spotId, dayId, index), dayId));
  };

  // The list's pan only takes over after the row's long-press starts a drag,
  // so vertical scrolling and the row's horizontal swipe stay free.
  // The library types this prop with Gesture Handler 3's hook type but drives
  // it as the legacy builder (as it does its own default) at runtime.
  const panGesture = useMemo(
    () =>
      Gesture.Pan().activateAfterLongPress(PLAN_DRAG_DELAY_MS + 20) as unknown as ComponentProps<
        typeof ReorderableList
      >['panGesture'],
    []
  );

  const renderItem = ({ item }: { item: PlanRow }) => {
    if (item.kind === 'day') {
      const day = plan.days.find((current) => current.id === item.dayId);
      if (!day) return null;
      const located = day.stops.filter((id) => coordinates.has(id)).length;
      return (
        <PlanDayHeader
          dayId={day.id}
          label={labelDay(day)}
          name={day.name}
          stopCount={day.stops.length}
          travelMinutes={travelByDay.get(day.id) ?? 0}
          active={day.id === activeDay.id}
          editing={editingDayId === day.id}
          directions={located > 0 ? directionItems(day) : []}
          menuItems={dayMenu(day)}
          canOptimize={located > 2}
          onActivate={activateDay}
          onOptimize={() => edit((current) => optimizePlanDay(current, day.id, coordinates))}
          onRename={(name) => {
            setEditingDayId(null);
            edit((current) => renamePlanDay(current, day.id, name));
          }}
        />
      );
    }
    if (item.kind === 'empty') {
      return (
        <View style={[styles.empty, { borderColor: theme.glassBorder }]}>
          <ThemedText variant="bodySmall" tone="secondary" style={styles.fill}>
            {t('pilgrimage.planner.emptyDay')}
          </ThemedText>
          <ThemedButton
            size="sm"
            variant="secondary"
            label={t('pilgrimage.planner.explore')}
            onPress={explore}
          />
        </View>
      );
    }
    const count = plan.days.find((day) => day.id === item.dayId)?.stops.length ?? 0;
    return (
      <PlanStopRow
        spotId={item.spotId}
        index={item.index}
        count={count}
        meta={intents[item.spotId]?.meta}
        scene={plan.scenes?.[item.spotId]}
        located={coordinates.has(item.spotId)}
        selected={focusedId === item.spotId}
        leg={legs.get(item.spotId)}
        onSelect={selectStop}
        onReorder={nudgeStop}
        onRemove={removeStop}
        menuItems={stopMenu(item.spotId)}
      />
    );
  };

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
        <ThemedText variant="titleLarge" weight="700" style={styles.fill} numberOfLines={1}>
          {t('pilgrimage.planner.title')}
        </ThemedText>
        {plan.days.length > 1 ? (
          <DropdownButton
            accessibilityLabel={t('pilgrimage.planner.jumpToDay')}
            value={activeDay.id}
            options={plan.days.map((day) => ({
              value: day.id,
              label: labelDay(day),
              detail: String(day.stops.length),
            }))}
            onChange={(dayId) => {
              activateDay(dayId);
              scrollToRow(`day:${dayId}`);
            }}
          />
        ) : null}
        <ThemedIconButton
          accessibilityLabel={t('pilgrimage.planner.explore')}
          icon={(color) => <Ionicons name="map-outline" size={22} color={color} />}
          onPress={explore}
        />
      </View>
      <View style={styles.mapWrap}>
        <AgentProposalBanner kind="plan" onApplied={() => setSnapshot(loadPlanSync())} />
        <PlanDayMap
          dayId={activeDay.id}
          markers={markers}
          height={Math.round(windowHeight * 0.3)}
          selectedId={focusedId}
          onMarkerPress={(id) => {
            setSelectedId(id);
            scrollToRow(`stop:${id}`);
          }}
        />
      </View>
      <ReorderableList
        ref={listRef}
        data={rows}
        keyExtractor={(row) => row.key}
        renderItem={renderItem}
        extraData={[focusedId, editingDayId, activeDay.id, intents, legs, activeGeo.length]}
        onReorder={onReorder}
        panGesture={panGesture}
        keyboardShouldPersistTaps="handled"
        onScrollToIndexFailed={({ averageItemLength, index }) =>
          listRef.current?.scrollToOffset({ offset: averageItemLength * index, animated: true })
        }
        contentContainerStyle={[styles.list, { paddingBottom: bottomPad(insets) + TabBar.height }]}
        ListFooterComponent={
          <View style={styles.footer}>
            <ThemedButton
              variant="ghost"
              label={t('pilgrimage.planner.addDay')}
              icon={<Ionicons name="add" size={18} color={theme.accent} />}
              disabled={plan.days.length >= MAX_PLAN_DAYS}
              onPress={() => edit((current) => addPlanDay(current, `day-${Date.now()}`))}
            />
          </View>
        }
      />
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
  fill: { flex: 1 },
  mapWrap: { paddingHorizontal: Spacing.screenPadding, paddingBottom: Spacing.xs, gap: Spacing.sm },
  list: { paddingHorizontal: Spacing.screenPadding },
  empty: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    marginTop: Spacing.xs,
    padding: Spacing.sm,
    borderRadius: Radius.card,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  footer: { alignItems: 'flex-start', paddingTop: Spacing.md },
});
