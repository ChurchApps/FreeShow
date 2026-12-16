/**
 * Serializes ChurchTools work in the renderer.
 *
 * Provider loads, manual syncs and calendar syncs all talk to the same
 * ChurchTools provider session in the main process. Running them one after
 * another prevents two flows from initializing/connecting the provider at the
 * same time; a failed task never blocks the queue.
 */
let tail: Promise<unknown> = Promise.resolve()

export function queueChurchToolsSync<T>(task: () => Promise<T>): Promise<T> {
    const run = tail.then(task, task)
    tail = run.then(
        () => undefined,
        () => undefined
    )
    return run
}
