import { mount, unmount, type Component } from "svelte"

// mount a component by hand, with props that can be updated afterwards
// "createClassComponent" from "svelte/legacy" can't be used in an action, as it flushes synchronously inside the running update,
// and Svelte then never finishes that update, so every effect created after it is kept in memory
export function mountComponent<Props extends Record<string, any>>(component: Component<Props>, target: HTMLElement, initialProps: Props) {
    const props = $state({ ...initialProps }) as Props
    const instance = mount(component, { target, props, intro: false })

    return {
        update: (newProps: Partial<Props>) => Object.assign(props, newProps),
        destroy: () => unmount(instance)
    }
}
