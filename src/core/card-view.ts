import { App, Component, setIcon } from 'obsidian';
import { buildCardBlock } from './card-block';
import { addCopyButton } from './buttons';
import {
	renderDescription,
	renderNotesPanel,
	renderProblems,
	renderScopeBadge,
	renderStepBadge,
	renderTags,
	renderTitle,
	renderTypeIcon,
} from './field-renderers';
import type { NotesPanel } from './field-renderers';
import { normalizeLanguage, renderCodeString } from './markdown';
import { formatProblem } from './problem-text';
import { createCardShell } from './shell';
import { substituteVariables } from './variables';
import type { CardBlock, CardTypeDefinition, CardVariable } from './types';

/** What a render needs from the settings; CardKitSettings satisfies this. */
export interface CardRenderSettings {
	customTypes: readonly CardTypeDefinition[];
	accentColor: string;
	notesDefaultOpen: boolean;
	globalVariables: readonly CardVariable[];
}

export interface CardViewOptions {
	app: App;
	settings: CardRenderSettings;
	sourcePath: string;
	/** Lifecycle owner for the rendered markdown, built on the fresh root. */
	componentFor(root: HTMLElement): Component;
	/** Opening fence line in the file, so problems can name absolute lines. */
	sectionStartLine: number | null;
	/** Extra footer buttons; the note renderer puts 编辑 here. */
	footerActions?: (parent: HTMLElement, block: CardBlock, problemTexts: readonly string[]) => void;
}

/** Our own top level element inside the code block container. */
const ROOT_CLASS = 'card-kit-root';

/**
 * Fresh root for one render.
 *
 * Obsidian can hand the same element to the processor more than once (a section
 * re-render, or a plugin reload while the note is open). Removing our previous
 * root first keeps exactly one card in the DOM instead of stacking copies.
 * Only elements we created ourselves are touched.
 */
export function resetRoot(el: HTMLElement): HTMLElement {
	for (const child of Array.from(el.children)) {
		if (child.classList.contains(ROOT_CLASS)) child.remove();
	}
	return el.createDiv({ cls: ROOT_CLASS });
}

/**
 * Render one card block into `parent`.
 *
 * Deliberately free of the post processor context: the code block processor
 * passes Obsidian's section info and lifecycle, while the type designer passes
 * neither and renders the very same markup into a modal. One render path means
 * the preview cannot drift from the note.
 */
export async function renderCardView(
	parent: HTMLElement,
	language: string,
	source: string,
	options: CardViewOptions,
): Promise<CardBlock> {
	const block = buildCardBlock(language, source, options.settings.customTypes);
	const root = resetRoot(parent);
	const shell = createCardShell(root, {
		type: block.type,
		// A type's own accent wins over the global one, so one type can look
		// different from the rest inside the same note.
		accentColor: block.accent === '' ? options.settings.accentColor : block.accent,
	});
	const component = options.componentFor(root);

	renderTypeIcon(shell.titleRow, block.icon);
	renderStepBadge(shell.titleRow, block.header.step);
	renderTitle(shell.titleRow, block.header.title);
	renderScopeBadge(shell.metaRow, block.header.scope);
	renderTags(shell.metaRow, block.header.tags);
	await renderDescription(
		options.app,
		shell.descArea,
		block.header.description,
		options.sourcePath,
		component,
	);

	const blockLanguage = block.header.language;
	if (blockLanguage !== null && blockLanguage.trim() !== '') {
		shell.footer.createDiv({ cls: 'card-kit-lang', text: normalizeLanguage(blockLanguage) });
	}

	const problemTexts = block.problems.map((problem) =>
		formatProblem(problem, options.sectionStartLine),
	);

	const notesOpen = options.settings.notesDefaultOpen;
	const notesPanel = block.options.notes
		? renderNotesPanel(shell.body, block.header.notes, notesOpen)
		: null;
	const actions = shell.footer.createDiv({ cls: 'card-kit-actions' });
	options.footerActions?.(actions, block, problemTexts);
	if (notesPanel !== null) {
		addNotesButton(actions, notesPanel, notesOpen);
	}
	if (block.options.copy) {
		addCopyButtons(actions, block.body, options.settings.globalVariables);
	}

	const codeArea = shell.body.createDiv({ cls: 'card-kit-code' });
	await renderCodeString(
		options.app,
		block.body,
		blockLanguage,
		codeArea,
		options.sourcePath,
		component,
	);

	renderProblems(shell.footer, problemTexts);

	if (!hasHeaderContent(block)) shell.header.detach();
	// Nothing to show (no language badge, no buttons, no problems): drop the bar.
	if (shell.footer.childElementCount === 0) shell.footer.detach();
	return block;
}

function hasHeaderContent(block: CardBlock): boolean {
	const header = block.header;
	return (
		header.step !== null ||
		header.title !== null ||
		header.description !== null ||
		header.scope !== null ||
		header.tags.length > 0 ||
		header.notes.length > 0
	);
}

function addNotesButton(parent: HTMLElement, panel: NotesPanel, initiallyOpen: boolean): void {
	const button = parent.createEl('button', { cls: 'card-kit-btn' });
	setIcon(button.createSpan({ cls: 'card-kit-btn-icon' }), 'book-open');
	const label = button.createSpan({ text: notesLabel(initiallyOpen, panel.count) });
	button.setAttribute('aria-controls', panel.id);
	button.setAttribute('aria-expanded', initiallyOpen ? 'true' : 'false');
	button.addEventListener('click', () => {
		const nowVisible = panel.toggle();
		label.setText(notesLabel(nowVisible, panel.count));
		button.setAttribute('aria-expanded', nowVisible ? 'true' : 'false');
	});
}

/** Toggle caption, with the number of annotations so it is worth clicking. */
function notesLabel(open: boolean, count: number): string {
	return (open ? '收起解析' : '语法解析') + ' (' + String(count) + ')';
}

/**
 * Copy the body, with {{placeholders}} replaced when global variables exist.
 * The raw variant is only offered when there is something to replace, so the
 * footer does not grow a useless button.
 */
function addCopyButtons(parent: HTMLElement, body: string, variables: readonly CardVariable[]): void {
	const replaces = variables.length > 0;
	addCopyButton(
		parent,
		'复制',
		() => (replaces ? substituteVariables(body, variables) : body),
		replaces ? '代码已复制（变量已替换）' : '代码已复制',
	);
	if (replaces) {
		addCopyButton(parent, '复制原文', () => body, '已复制未替换的原文');
	}
}
