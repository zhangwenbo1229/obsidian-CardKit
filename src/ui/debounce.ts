/**
 * Trailing debounce, for settings fields that would otherwise write to disk on
 * every keystroke. Obsidian's own debounce helper needs 1.10; this plugin
 * supports 1.5.7, so it carries two dozen lines of its own.
 */
export function debounce(run: () => void, waitMs: number): () => void {
	let timer: number | null = null;
	return () => {
		if (timer !== null) window.clearTimeout(timer);
		timer = window.setTimeout(() => {
			timer = null;
			run();
		}, waitMs);
	};
}
