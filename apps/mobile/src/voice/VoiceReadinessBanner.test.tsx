// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { View } from 'react-native';
import { PaperProvider } from 'react-native-paper';

import { carnetLight } from '../lib/theme';

vi.mock('./sttReadiness', () => ({
  checkSttReadiness: vi.fn(async () => ({ state: 'needs-model' })),
  triggerVoiceModelDownload: vi.fn(async () => 'scheduled'),
}));
vi.mock('./sttOnboarding', () => ({
  describeReadiness: () => ({ body: 'English voice model missing' }),
  markOnboardingPrompted: vi.fn(async () => undefined),
  shouldPromptProactively: () => true,
  wasOnboardingPrompted: vi.fn(async () => false),
}));

import { VoiceReadinessBanner } from './VoiceReadinessBanner';

afterEach(cleanup);

it("shows the download message on the screen, not inside Home's list header", async () => {
  render(
    <PaperProvider theme={carnetLight}>
      <View testID="list-header">
        <VoiceReadinessBanner />
      </View>
    </PaperProvider>,
  );
  await screen.findByText('English voice model missing');
  fireEvent.click(screen.getByText('Download model'));

  const message = await screen.findByText(/Downloading the English voice model/);
  expect(screen.getByTestId('list-header').contains(message)).toBe(false);
});
