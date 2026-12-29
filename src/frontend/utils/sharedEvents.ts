type Handlers = { [K in keyof WindowEventMap]?: (event: WindowEventMap[K]) => void }

const subscribers = new Set<Handlers>()
const attachedEvents = new Set<string>()

/**
 * Listen to window events with one shared listener per event type.
 * Use this instead of <svelte:window> in components rendered many times (e.g. list items), as adding & removing thousands of listeners is slow.
 * @returns a function that stops listening
 */
export function listenToWindow(handlers: Handlers) {
    Object.keys(handlers).forEach((type) => {
        if (attachedEvents.has(type)) return
        attachedEvents.add(type)
        window.addEventListener(type, callSubscribers)
    })

    subscribers.add(handlers)
    return () => {
        subscribers.delete(handlers)
    }
}

function callSubscribers(event: Event) {
    // same as native listeners: added ones wait for the next event, removed ones are not called, and an error does not stop the others
    for (const handlers of [...subscribers]) {
        const handler = handlers[event.type as keyof WindowEventMap] as ((event: Event) => void) | undefined
        if (!handler || !subscribers.has(handlers)) continue

        try {
            handler(event)
        } catch (err) {
            reportError(err)
        }
    }
}

type ElementHandlers = { [K in keyof HTMLElementEventMap]?: (event: any) => void }

const elementHandlers = new WeakMap<EventTarget, ElementHandlers>()

/**
 * Action for listening to element events with the same function for every element: use:elementEvents={{ mousedown, click }}
 * Use this instead of on:event in components rendered many times, as every new listener function gets wrapped by Sentry.
 * The listeners are removed together with the element.
 */
export function elementEvents(elem: HTMLElement, handlers: ElementHandlers) {
    elementHandlers.set(elem, handlers)
    Object.keys(handlers).forEach((type) => elem.addEventListener(type, callElementHandler))
}

function callElementHandler(this: EventTarget, event: Event) {
    elementHandlers.get(this)?.[event.type as keyof HTMLElementEventMap]?.(event)
}
