import { Stack } from 'expo-router';

import { ExplorerMapView } from '../../../components/pilgrimage/home/ExplorerMapView';

/** Full-screen map of every known spot, pushed from the hub's map card. */
export default function PilgrimageMapRoute() {
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <ExplorerMapView />
    </>
  );
}
