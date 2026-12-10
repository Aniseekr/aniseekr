import { SegmentedControl } from '../../themed/SegmentedControl';
import { useT } from '../../../libs/i18n';

export type ScheduleSegment = 'tracking' | 'season';
export function ScheduleSegments({
  selected,
  trackedCount,
  seasonCount,
  onSelect,
}: {
  selected: ScheduleSegment;
  trackedCount: number | null;
  seasonCount: number | null;
  onSelect: (segment: ScheduleSegment) => void;
}) {
  const t = useT();
  const options = (['tracking', 'season'] as const).map((value) => {
    const count = value === 'tracking' ? trackedCount : seasonCount;
    const label =
      count === null
        ? t(value === 'tracking' ? 'tabs.schedule.trackingLabel' : 'tabs.schedule.seasonLabel')
        : t(value === 'tracking' ? 'tabs.schedule.tracking' : 'tabs.schedule.season', { count });
    return { value, label };
  });
  return <SegmentedControl options={options} value={selected} onChange={onSelect} />;
}
