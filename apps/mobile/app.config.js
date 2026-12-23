// app.json holds every setting. This file only applies the Google Play variant
// on top of it, when CARNET_CHANNEL=play is set for `expo prebuild`.
const { applyReleaseChannel } = require('./plugins/releaseChannel');

module.exports = ({ config }) => applyReleaseChannel(config, process.env.CARNET_CHANNEL);
