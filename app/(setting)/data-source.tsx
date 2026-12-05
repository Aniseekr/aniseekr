import { SettingsScreenLayout } from '../../components/setting/SettingsScreenLayout';
import { BrowseSourcePicker } from '../../components/settings/BrowseSourcePicker';
import { useT } from '../../libs/i18n';

export default function DataSourceScreen() {
  const t = useT();
  return (
    <SettingsScreenLayout title={t('settings.dataSourceScreen.title')}>
      <BrowseSourcePicker />
    </SettingsScreenLayout>
  );
}
