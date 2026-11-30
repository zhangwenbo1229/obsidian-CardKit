import { App, Editor, EditorPosition, EditorSuggest, TFile } from 'obsidian';
import type { EditorSuggestContext, EditorSuggestTriggerInfo } from 'obsidian';
import { collectLanguages, ENDPOINT_LANGUAGE } from '../core/card-block';
import { filterHeaderItems, suggestHeaderItems } from '../core/header-suggest';
import type { HeaderSuggestion } from '../core/header-suggest';
import { fenceLanguage, isFenceLine } from '../core/write-ops';
import type CardKitPlugin from '../main';

interface TriggerContext {
	replaceFrom: number;
	query: string;
	/** Header lines above the cursor, so keys already written are not offered. */
	headersBefore: readonly string[];
}

/** How far below the opening --- the header may extend, in lines. */
const HEADER_SCAN_LIMIT = 200;

/** Nearest fence line at or above `line`, or -1. Stops at the first one. */
function nearestFenceAbove(editor: Editor, line: number): number {
	for (let index = line; index >= 0; index -= 1) {
		if (isFenceLine(editor.getLine(index))) return index;
	}
	return -1;
}

/**
 * Completes card header keys and the two value lists, inside a card's --- header.
 *
 * Obsidian's own EditorSuggest is used rather than a raw CodeMirror completion
 * source: it is the documented extension point, needs no editor dependency and
 * works in both source and live preview. The candidate list itself is built by
 * core/header-suggest.ts, which is pure and covered by the smoke test.
 */
export class CardHeaderSuggest extends EditorSuggest<HeaderSuggestion> {
	private readonly plugin: CardKitPlugin;
	/** Context of the last trigger, so getSuggestions sees the same header lines. */
	private lastContext: TriggerContext | null = null;

	constructor(app: App, plugin: CardKitPlugin) {
		super(app);
		this.plugin = plugin;
	}

onTrigger(cursor: EditorPosition, editor: Editor, _file: TFile | null): EditorSuggestTriggerInfo | null {
		const context = this.headerContext(cursor, editor);
		this.lastContext = context;
		if (context === null || context.query === '') return null;
		return {
			start: { line: cursor.line, ch: context.replaceFrom },
			end: cursor,
			query: context.query,
		};
	}

getSuggestions(context: EditorSuggestContext): HeaderSuggestion[] {
		const headersBefore = this.lastContext === null ? [] : this.lastContext.headersBefore;
		const result = suggestHeaderItems(
			headersBefore,
			context.editor.getLine(context.start.line),
			context.end.ch,
		);
		if (result === null) return [];
		return filterHeaderItems(result.items, context.query);
	}

	renderSuggestion(item: HeaderSuggestion, el: HTMLElement): void {
		el.createDiv({ cls: 'card-kit-suggest-label', text: item.label });
		if (item.detail !== '') {
			el.createDiv({ cls: 'card-kit-suggest-detail', text: item.detail });
		}
	}

	selectSuggestion(item: HeaderSuggestion, _evt: MouseEvent | KeyboardEvent): void {
		const context = this.context;
		if (context === null) return;
		context.editor.replaceRange(item.insert, context.start, context.end);
		context.editor.setCursor({
			line: context.start.line,
			ch: context.start.ch + item.insert.length,
		});
		this.close();
	}

	/**
	 * Where the cursor sits, if that is inside a card's YAML header.
	 *
	 * Only the lines it needs are read (nearest fence, header, closing ---):
	 * onTrigger runs on every keystroke, and copying the whole document per
	 * character is not acceptable in a large note.
	 */
	private headerContext(cursor: EditorPosition, editor: Editor): TriggerContext | null {
		const open = nearestFenceAbove(editor, cursor.line);
		if (open === -1 || cursor.line <= open + 1) return null;

		const language = fenceLanguage(editor.getLine(open));
		if (language === ENDPOINT_LANGUAGE) return null;
		if (!collectLanguages(this.plugin.settings.customTypes).includes(language)) return null;

		// The nearest fence above is the opening one only when a --- header follows
		// it; otherwise it closed an earlier block.
		if (editor.getLine(open + 1).trim() !== '---') return null;

		const limit = Math.min(editor.lineCount(), open + HEADER_SCAN_LIMIT);
		let close = -1;
		for (let index = open + 2; index < limit; index += 1) {
			const text = editor.getLine(index);
			if (text.trim() === '---') {
				close = index;
				break;
			}
			if (isFenceLine(text)) break;
		}
		if (close === -1 || cursor.line >= close) return null;

		const headersBefore: string[] = [];
		for (let index = open + 2; index < cursor.line; index += 1) {
			headersBefore.push(editor.getLine(index));
		}

		const result = suggestHeaderItems(headersBefore, editor.getLine(cursor.line), cursor.ch);
		if (result === null) return null;
		return { replaceFrom: result.replaceFrom, query: result.query, headersBefore: headersBefore };
	}
}
