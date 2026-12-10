/* eslint-env node */
const { withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

/**
 * Re-creates ios/ci_scripts/ci_*.sh after `expo prebuild --clean` wipes ios/.
 * Xcode Cloud only runs hooks that sit next to the workspace, so the committed
 * copies under ios/ci_scripts/ must survive prebuild. Source of truth: ci-scripts/.
 */
const withXcodeCloudScripts = (config) =>
  withDangerousMod(config, [
    'ios',
    async (modConfig) => {
      const sourceDir = path.join(modConfig.modRequest.projectRoot, 'ci-scripts');
      const destDir = path.join(modConfig.modRequest.platformProjectRoot, 'ci_scripts');
      if (!fs.existsSync(sourceDir)) return modConfig;

      fs.mkdirSync(destDir, { recursive: true });
      for (const name of fs.readdirSync(sourceDir)) {
        if (!/^ci_.*\.sh$/.test(name)) continue;
        const dest = path.join(destDir, name);
        fs.copyFileSync(path.join(sourceDir, name), dest);
        fs.chmodSync(dest, 0o755);
      }
      return modConfig;
    },
  ]);

module.exports = withXcodeCloudScripts;
