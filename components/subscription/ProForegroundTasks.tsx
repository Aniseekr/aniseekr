// Work tied to the app coming to the foreground (and leaving it). Renders nothing.
// Auto-sync and auto reminders are Pro; the widget is refreshed for everyone so
// it can show its locked state, and again on the way out so the home screen
// reflects what was just changed in the app.
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useSubscription } from '../../context/SubscriptionContext';
import { maybeAutoSync } from '../../libs/services/sync/auto-sync';
import { refreshAutoEpisodeReminders } from '../../libs/services/notifications/auto-episode-reminders';
import { runAfterInteractions } from '../../libs/utils/after-interactions';
import { refreshAiringWidget } from '../../libs/services/widgets/airing-widget';
import { syncAgents } from '../../libs/services/agent/agent-sync';

export function ProForegroundTasks() {
  const { isPro } = useSubscription();

  useEffect(() => {
    const onForeground = () => {
      void refreshAiringWidget(isPro);
      if (!isPro) return;
      void maybeAutoSync(true);
      void refreshAutoEpisodeReminders(true);
      // Nothing is sent unless the user connected an assistant.
      void syncAgents();
    };
    // First run waits for idle so it stays off the splash / home-prefetch path;
    // later foreground transitions call it directly.
    const initial = runAfterInteractions(onForeground);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') onForeground();
      else if (state === 'background') void refreshAiringWidget(isPro);
    });
    return () => {
      initial.cancel();
      sub.remove();
    };
  }, [isPro]);

  return null;
}
