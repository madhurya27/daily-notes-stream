/**
 * `work`'s result, or a failure naming `what` once `ms` have passed. The work
 * itself goes on: a command already sent to the device cannot be taken back.
 */
export async function within<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
        // eslint-disable-next-line no-restricted-syntax -- a deadline to give up, not a wait: the work ends it.
        timer = setTimeout(() => reject(new Error(`${what} took over ${ms} ms`)), ms);
    });
    try {
        return await Promise.race([work, late]);
    } finally {
        clearTimeout(timer);
    }
}
