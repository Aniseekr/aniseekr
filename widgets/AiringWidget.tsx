// Home-screen widget: the next episodes of the shows the user is watching.
// Runs in the widget extension's own runtime ('widget' directive): no hooks,
// no imports of app code, nothing from module scope. Every string and state
// arrives through props, worked out by libs/services/widgets/airing-widget.ts.
//
// The SwiftUI names below are declared, not imported. The 'widget' directive
// turns the component into a string that the extension's runtime evaluates
// with those names in scope, so the app never uses them; importing them made
// the app evaluate all of @expo/ui/swift-ui on the JS thread (0.4-0.55 s) the
// first time the widget was refreshed.
import { createWidget, type WidgetEnvironment } from 'expo-widgets';

type SwiftUI = typeof import('@expo/ui/swift-ui');
type Modifiers = typeof import('@expo/ui/swift-ui/modifiers');
declare const HStack: SwiftUI['HStack'];
declare const Spacer: SwiftUI['Spacer'];
declare const Text: SwiftUI['Text'];
declare const VStack: SwiftUI['VStack'];
declare const containerBackground: Modifiers['containerBackground'];
declare const font: Modifiers['font'];
declare const foregroundStyle: Modifiers['foregroundStyle'];
declare const lineLimit: Modifiers['lineLimit'];
declare const widgetURL: Modifiers['widgetURL'];
declare const PlatformColor: typeof import('react-native').PlatformColor;

export type AiringWidgetProps = {
  /** 'ready' lists `items`; every other state shows `message`. */
  state: 'ready' | 'empty' | 'stale' | 'locked';
  heading: string;
  message: string;
  items: { title: string; detail: string }[];
  /** Opened when the widget is tapped. */
  url: string;
};

const AiringWidget = (props: AiringWidgetProps, environment: WidgetEnvironment) => {
  'widget';
  const shown = props.items.slice(0, environment.widgetFamily === 'systemSmall' ? 1 : 3);
  return (
    <VStack
      alignment="leading"
      spacing={6}
      modifiers={[
        containerBackground(PlatformColor('systemBackground'), 'widget'),
        widgetURL(props.url),
      ]}>
      <Text
        modifiers={[
          font({ textStyle: 'caption', weight: 'bold' }),
          foregroundStyle(PlatformColor('secondaryLabel')),
        ]}>
        {props.heading}
      </Text>
      {props.state === 'ready' ? (
        shown.map((item) => (
          <VStack key={item.title} alignment="leading" spacing={1}>
            <Text
              modifiers={[font({ textStyle: 'subheadline', weight: 'semibold' }), lineLimit(1)]}>
              {item.title}
            </Text>
            <Text
              modifiers={[
                font({ textStyle: 'caption' }),
                foregroundStyle(PlatformColor('secondaryLabel')),
                lineLimit(1),
              ]}>
              {item.detail}
            </Text>
          </VStack>
        ))
      ) : (
        <Text
          modifiers={[
            font({ textStyle: 'subheadline' }),
            foregroundStyle(PlatformColor('secondaryLabel')),
          ]}>
          {props.message}
        </Text>
      )}
      <HStack>
        <Spacer />
      </HStack>
      <Spacer />
    </VStack>
  );
};

export default createWidget('AiringWidget', AiringWidget, {
  state: 'stale',
  heading: 'Aniseekr',
  message: '',
  items: [],
  url: 'aniseeker:///bangumi',
});
