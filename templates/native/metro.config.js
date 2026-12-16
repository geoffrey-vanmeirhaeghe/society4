// The shared theme (colours as CSS variables) is the NativeWind input.
// The shared packages live in ../../packages, so Metro watches the repository root too.
const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

const config = getDefaultConfig(__dirname);
config.watchFolders = [path.resolve(__dirname, "../../packages")];
config.resolver.nodeModulesPaths = [path.resolve(__dirname, "node_modules")];

module.exports = withNativeWind(config, { input: require.resolve("@society4/theme/native.css") });
