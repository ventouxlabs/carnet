// The Google Play variant of the app config, applied by app.config.js.
//
// Play reviews two parts of the GitHub build in ways Carnet is unlikely to pass:
//   - The Android Auto messaging entry. Google's car rules require messages
//     between people, and a failed car review blocks the phone app as well.
//   - The specialUse foreground service behind the persistent capture
//     notification, which runs until the user turns it off.
// Both come from withCaptureNotification, so the Play build leaves that plugin
// out. The JS side needs no flag: with no native module registered,
// captureNotification.isAvailable() is false and Settings hides the toggle.

const NOTIFICATION_PLUGIN = './plugins/withCaptureNotification';

// Used only by the capture notification. Blocked as well as unrequested, so a
// library manifest cannot bring one back.
const NOTIFICATION_PERMISSIONS = [
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_SPECIAL_USE',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.RECEIVE_BOOT_COMPLETED',
];

function applyReleaseChannel(config, channel) {
  if (!channel || channel === 'github') return config;
  if (channel !== 'play') {
    throw new Error(`CARNET_CHANNEL must be "github" or "play", got "${channel}"`);
  }

  const plugins = config.plugins ?? [];
  const kept = plugins.filter(
    (entry) => (Array.isArray(entry) ? entry[0] : entry) !== NOTIFICATION_PLUGIN,
  );
  // A renamed plugin must fail here, not ship in the Play build unnoticed.
  if (kept.length === plugins.length) {
    throw new Error(`Play build: ${NOTIFICATION_PLUGIN} is not in app.json's plugins`);
  }

  const android = config.android ?? {};
  return {
    ...config,
    plugins: kept,
    android: {
      ...android,
      permissions: (android.permissions ?? []).filter(
        (p) => !NOTIFICATION_PERMISSIONS.includes(p),
      ),
      blockedPermissions: [
        ...(android.blockedPermissions ?? []),
        ...NOTIFICATION_PERMISSIONS,
      ],
    },
  };
}

module.exports = { applyReleaseChannel, NOTIFICATION_PERMISSIONS, NOTIFICATION_PLUGIN };
