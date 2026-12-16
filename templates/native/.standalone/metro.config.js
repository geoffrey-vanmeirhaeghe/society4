// The shared theme (colours as CSS variables) is the NativeWind input.
const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

const config = getDefaultConfig(__dirname);

module.exports = withNativeWind(config, { input: require.resolve("@society4/theme/native.css") });
