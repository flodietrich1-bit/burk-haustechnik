const fs = require('fs');
const path = require('path');

module.exports = ({ config }) => {
  const manifestPath = path.resolve(__dirname, 'assets', 'tenant-icons', 'manifest.json');
  let tenantIcons = [];

  try {
    if (fs.existsSync(manifestPath)) {
      const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (Array.isArray(raw?.icons)) {
        tenantIcons = raw.icons
          .filter((item) => item?.name && item?.ios && item?.android?.foregroundImage)
          .map(({ name, ios, android }) => ({ name, ios, android }));
      }
    }
  } catch (err) {
    console.warn('[app.config.js] Could not read tenant icons manifest:', err.message);
  }

  const basePlugins = Array.isArray(config.plugins) ? config.plugins : [];
  const plugins = basePlugins.map((plugin) => {
    const pluginName = Array.isArray(plugin) ? plugin[0] : plugin;
    if (pluginName === 'expo-alternate-app-icons') {
      return ['expo-alternate-app-icons', tenantIcons];
    }
    return plugin;
  });

  return {
    ...config,
    plugins,
  };
};
