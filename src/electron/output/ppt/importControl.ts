// Cancel / watchdog helpers for the PowerPoint (presentation) import.
// NOTE: this module must not import "electron", so it can be tested in plain Node.

export class ImportCancelledError extends Error {
    constructor(message = "Cancelled") {
        super(message)
        this.name = "ImportCancelledError"
    }
}

// the import was stopped because nothing happened for too long
export function createImportTimeoutError(message = "The import stopped because nothing happened for too long"): ImportCancelledError {
    const error = new ImportCancelledError(message)
    error.name = "ImportTimeoutError"
    return error
}

export function isCancelledError(err: unknown): boolean {
    const name = (err as any)?.name
    return name === "ImportCancelledError" || name === "ImportTimeoutError" || name === "AbortError"
}

// the error an aborted signal stands for
export function getAbortError(signal: AbortSignal): Error {
    const reason = signal.reason
    if (reason instanceof ImportCancelledError) return reason
    return new ImportCancelledError(typeof reason === "string" ? reason : undefined)
}

export function throwIfAborted(signal?: AbortSignal) {
    if (signal?.aborted) throw getAbortError(signal)
}

// the result of the promise, or the abort error as soon as the signal is aborted (the promise itself keeps running, its result is ignored)
export function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!signal) return promise
    if (signal.aborted) {
        promise.catch(() => undefined)
        return Promise.reject(getAbortError(signal))
    }

    return new Promise<T>((resolve, reject) => {
        const onAbort = () => reject(getAbortError(signal))
        signal.addEventListener("abort", onAbort, { once: true })
        promise.then(
            (value) => {
                signal.removeEventListener("abort", onAbort)
                resolve(value)
            },
            (err) => {
                signal.removeEventListener("abort", onAbort)
                reject(err)
            }
        )
    })
}

// lets other work (like the UI of the main process) run between heavy steps
export function yieldToEventLoop(): Promise<void> {
    return new Promise((resolve) => setImmediate(resolve))
}

/// // WATCHDOG /////

export interface IdleWatchdog {
    // activity: restarts the idle time
    poke: () => void
    stop: () => void
}

// calls onTimeout when poke() was not called for idleMs
export function createIdleWatchdog(idleMs: number, onTimeout: () => void): IdleWatchdog {
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false

    const start = () => {
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => {
            if (stopped) return
            stopped = true
            onTimeout()
        }, idleMs)
    }
    start()

    return {
        poke: () => {
            if (!stopped) start()
        },
        stop: () => {
            stopped = true
            if (timer) clearTimeout(timer)
        }
    }
}

/// // REGISTRY /////

export interface ImportRegistry {
    start: (key: string) => AbortController
    finish: (key: string, controller: AbortController) => void
    cancel: (key: string) => boolean
    size: () => number
}

// the running imports (by file path), so they can be cancelled from the UI
export function createImportRegistry(): ImportRegistry {
    const controllers = new Map<string, AbortController>()

    return {
        start: (key) => {
            // the same file imported twice: the old import is replaced
            controllers.get(key)?.abort(new ImportCancelledError("Replaced by a new import"))

            const controller = new AbortController()
            controllers.set(key, controller)
            return controller
        },
        finish: (key, controller) => {
            if (controllers.get(key) === controller) controllers.delete(key)
        },
        cancel: (key) => {
            const controller = controllers.get(key)
            if (!controller) return false

            controller.abort(new ImportCancelledError())
            return true
        },
        size: () => controllers.size
    }
}
