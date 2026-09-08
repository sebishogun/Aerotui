/** One owned inspection shared by readers with independent cancellation. */
export class SharedInspection<T> {
	private readonly controller = new AbortController();
	private operation?: Promise<T | null>;
	private readers = 0;
	private completed = false;
	constructor(
		private readonly inspect: (signal: AbortSignal) => Promise<T | null>,
		private readonly onSettled?: () => void,
	) {}
	get active(): boolean { return !this.completed && !this.controller.signal.aborted; }
	get cancelled(): boolean { return this.controller.signal.aborted; }
	cancel(): void { this.controller.abort(); }
	read(signal?: AbortSignal): Promise<T | null> {
		if (signal?.aborted || this.controller.signal.aborted) return Promise.resolve(null);
		this.readers++;
		this.operation ??= Promise.resolve().then(() => this.controller.signal.aborted ? null : this.inspect(this.controller.signal)).finally(() => {
			this.completed = true;
			this.onSettled?.();
		});
		return new Promise<T | null>((resolve, reject) => {
			let subscribed = true;
			let finished = false;
			let cancelled = false;
			const release = (): void => {
				if (!subscribed) return;
				subscribed = false;
				this.readers--;
				if (this.readers === 0 && !this.completed) this.controller.abort();
			};
			const finish = (value: T | null, failed = false, error?: unknown): void => {
				if (finished) return;
				finished = true;
				signal?.removeEventListener("abort", abort);
				release();
				if (cancelled || this.controller.signal.aborted) resolve(null);
				else if (failed) reject(error);
				else resolve(value);
			};
			const abort = (): void => {
				cancelled = true;
				release();
				// Other readers still own the work. The last reader waits for owned
				// subprocess cleanup; a collector can flag uncooperative adapters.
				if (this.readers > 0 || this.completed) finish(null);
			};
			signal?.addEventListener("abort", abort, { once: true });
			this.operation!.then(value => finish(value), error => finish(null, true, error));
			if (signal?.aborted) abort();
		});
	}
}
