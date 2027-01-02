class DependencyInjector {
    services = new Map();
    instances = new Map();
    register(name, factory, dependencies = [], singleton = true) {
        this.services.set(name, { factory, dependencies, singleton });
    }
    resolve(name) {
        const service = this.services.get(name);
        if (!service) {
            throw new Error(`Service "${name}" not registered`);
        }
        if (service.singleton && this.instances.has(name)) {
            return this.instances.get(name).instance;
        }
        const deps = service.dependencies?.map(dep => this.resolve(dep)) || [];
        const instance = service.factory(...deps);
        if (service.singleton) {
            this.instances.set(name, { instance, singleton: true });
        }
        return instance;
    }
    has(name) {
        return this.services.has(name);
    }
    clear() {
        this.services.clear();
        this.instances.clear();
    }
}
const di = new DependencyInjector();

export { DependencyInjector, di };
//# sourceMappingURL=di.js.map
