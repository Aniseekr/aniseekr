/* eslint-env node */
const { withDangerousMod } = require('@expo/config-plugins');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

/**
 * Ships react-native-vision-camera-resizer's shader as a precompiled
 * default.metallib instead of compiling ResizerKernels.metal during Archive.
 * Xcode Cloud workers do not reliably have the optional Metal Toolchain, and
 * `xcodebuild -downloadComponent MetalToolchain` fails there (exit 70).
 * The resource bundle name stays VisionCameraResizerShaders, so the pod's
 * `makeDefaultLibrary(bundle:)` lookup is unchanged.
 *
 * Regenerate with scripts/build-vision-camera-resizer-metallib.sh after a
 * resizer bump, then update both pins below.
 */
const PACKAGE_NAME = 'react-native-vision-camera-resizer';
const SOURCE_RESOURCE = '"VisionCameraResizerShaders" => ["ios/Metal/ResizerKernels.metal"],';
const PRECOMPILED_RESOURCE = '"VisionCameraResizerShaders" => ["ios/Metal/default.metallib"],';
const EXPECTED_SOURCE_SHA256 = '7b7a7145ced739d2be3fd2338c2921c49a8656e524dd8ac6e1d524da39ced43c';
const EXPECTED_LIBRARY_SHA256 = '72fb5b0e0631447080b3c79b54483405f4772f23452e08eba54e375fb135b307';

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function stagePrecompiledLibrary(projectRoot) {
  const packageRoot = path.dirname(
    require.resolve(`${PACKAGE_NAME}/package.json`, { paths: [projectRoot] })
  );
  const sourcePath = path.join(packageRoot, 'ios', 'Metal', 'ResizerKernels.metal');
  const assetPath = path.join(
    projectRoot,
    'native-assets',
    'VisionCameraResizer',
    'default.metallib'
  );
  const podspecPath = path.join(packageRoot, 'VisionCameraResizer.podspec');

  if (sha256(sourcePath) !== EXPECTED_SOURCE_SHA256) {
    throw new Error(
      '[with-precompiled-resizer-metal] ResizerKernels.metal changed; run scripts/build-vision-camera-resizer-metallib.sh and update the pins'
    );
  }
  if (sha256(assetPath) !== EXPECTED_LIBRARY_SHA256) {
    throw new Error(
      '[with-precompiled-resizer-metal] native-assets default.metallib is missing or not the pinned build'
    );
  }
  const podspec = fs.readFileSync(podspecPath, 'utf8');
  if (!podspec.includes(SOURCE_RESOURCE) && !podspec.includes(PRECOMPILED_RESOURCE)) {
    throw new Error(
      '[with-precompiled-resizer-metal] VisionCameraResizer.podspec resource shape changed'
    );
  }

  fs.copyFileSync(assetPath, path.join(packageRoot, 'ios', 'Metal', 'default.metallib'));
  fs.writeFileSync(podspecPath, podspec.replace(SOURCE_RESOURCE, PRECOMPILED_RESOURCE));
}

const withPrecompiledResizerMetal = (config) =>
  withDangerousMod(config, [
    'ios',
    async (modConfig) => {
      stagePrecompiledLibrary(modConfig.modRequest.projectRoot);
      return modConfig;
    },
  ]);

module.exports = withPrecompiledResizerMetal;
