import { Redirect } from 'expo-router';

/** Import is part of Accounts & sync now: connecting an account imports its list. */
export default function ImportScreen() {
  return <Redirect href="/(setting)/account" />;
}
