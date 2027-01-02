class OneKitPluginManager {
    plugins = new Map();
    installed = new Set();
    register(plugin, options) {
        if (this.plugins.has(plugin.name)) {
            console.warn(`Plugin "${plugin.name}" is already registered. Overwriting...`);
        }
        this.plugins.set(plugin.name, plugin);
        // Auto-install if not already installed
        if (!this.installed.has(plugin.name)) {
            try {
                plugin.install({}, options);
                this.installed.add(plugin.name);
            }
            catch (error) {
                console.error(`Failed to install plugin "${plugin.name}":`, error);
            }
        }
    }
    unregister(name) {
        const plugin = this.plugins.get(name);
        if (plugin && plugin.uninstall) {
            try {
                plugin.uninstall({});
                this.installed.delete(name);
            }
            catch (error) {
                console.error(`Failed to uninstall plugin "${name}":`, error);
            }
        }
        this.plugins.delete(name);
    }
    get(name) {
        return this.plugins.get(name);
    }
    list() {
        return Array.from(this.plugins.values());
    }
    clear() {
        for (const [name, plugin] of this.plugins) {
            if (plugin.uninstall && this.installed.has(name)) {
                try {
                    plugin.uninstall({});
                }
                catch (error) {
                    console.error(`Failed to uninstall plugin "${name}":`, error);
                }
            }
        }
        this.plugins.clear();
        this.installed.clear();
    }
}
const pluginManager = new OneKitPluginManager();

export { pluginManager };
//# sourceMappingURL=plugin.js.map
