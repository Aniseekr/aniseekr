import { SettingsScreenLayout } from '../../components/setting/SettingsScreenLayout';
import { WatchPlatformPicker } from '../../components/settings/WatchPlatformPicker';
import { useT } from '../../libs/i18n';

export default function WatchPlatformsScreen() {
  const t = useT();
  return (
    <SettingsScreenLayout title={t('settings.watchPlatforms')}>
      <WatchPlatformPicker />
    </SettingsScreenLayout>
  );
}
