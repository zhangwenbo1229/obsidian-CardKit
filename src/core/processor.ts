import { MarkdownPostProcessorContext, MarkdownRenderChild, Notice, setIcon } from 'obsidian';
import type CardKitPlugin from '../main';
import { CardEditModal } from '../ui/card-edit-modal';
import { collectLanguages, ENDPOINT_LANGUAGE, findDefinition } from './card-block';
import { renderCardView, resetRoot } from './card-view';
import { formatProblem } from './problem-text';
import { parseEndpoints } from './endpoint-parser';
import { renderEndpoints } from './endpoint-renderers';
import { renderProblems } from './field-renderers';
import { locateCardBlock, saveCardInner } from './writer';
import type { CardBlock } from './types';

/** Fence languages already handed to Obsidian, per plugin instance. */
const registeredLanguages = new WeakMap<CardKitPlugin, Set<string>>();

/**
 * Register a processor for every fence language that does not have one yet.
 *
 * Safe to call again after the settings change: existing handlers stay put and
 * only languages new to the settings get added. A language removed from the
 * settings keeps its handler until the plugin reloads; it then renders like any
 * other unknown fence (no definition, so no defaults are applied).
 */
export function syncCardProcessors(plugin: CardKitPlugin): void {
	let known = registeredLanguages.get(plugin);
	if (known === undefined) {
		known = new Set<string>();
		registeredLanguages.set(plugin, known);
	}
	for (const language of collectLanguages(plugin.settings.customTypes)) {
		if (known.has(language)) continue;
		known.add(language);
		plugin.registerMarkdownCodeBlockProcessor(language, (source, el, ctx) =>
			processBlock(plugin, language, source, el, ctx),
		);
	}
}

/** Endpoint blocks carry JSON, not a card header, so they render separately. */
async function processBlock(
	plugin: CardKitPlugin,
	language: string,
	source: string,
	el: HTMLElement,
	ctx: MarkdownPostProcessorContext,
): Promise<void> {
	if (language === ENDPOINT_LANGUAGE) {
		await processEndpoints(plugin, source, el, ctx);
		return;
	}
	await processCardBlock(plugin, language, source, el, ctx);
}

async function processEndpoints(
	plugin: CardKitPlugin,
	source: string,
	el: HTMLElement,
	ctx: MarkdownPostProcessorContext,
): Promise<void> {
	const root = resetRoot(el);
	const child = new MarkdownRenderChild(root);
	ctx.addChild(child);
	const parsed = parseEndpoints(source);
	// The endpoint block is a card type like any other now: its definition supplies
	// the icon, the accent and the copy switch.
	const definition = findDefinition(ENDPOINT_LANGUAGE, plugin.settings.customTypes);
	if (parsed.endpoints.length > 0) {
		await renderEndpoints(root, parsed.endpoints, {
			app: plugin.app,
			component: child,
			sourcePath: ctx.sourcePath,
			icon: definition === null ? '' : definition.icon,
			accent: definition === null ? '' : definition.accent,
			copy: definition === null ? true : definition.options.copy,
		});
	}
	const sectionInfo = ctx.getSectionInfo(el);
	renderProblems(
		root,
		parsed.problems.map((problem) =>
			formatProblem(problem, sectionInfo === null ? null : sectionInfo.lineStart),
		),
	);
}

/**
 * Render one card of a note.
 *
 * Everything here is Obsidian plumbing (section info, lifecycle); the markup
 * itself comes from core/card-view.ts, which the type designer reuses to render
 * exactly the same card into its preview.
 */
async function processCardBlock(
	plugin: CardKitPlugin,
	fenceLanguage: string,
	source: string,
	el: HTMLElement,
	ctx: MarkdownPostProcessorContext,
): Promise<void> {
	const sectionInfo = ctx.getSectionInfo(el);
	await renderCardView(el, fenceLanguage, source, {
		app: plugin.app,
		settings: plugin.settings,
		sourcePath: ctx.sourcePath,
		sectionStartLine: sectionInfo === null ? null : sectionInfo.lineStart,
		componentFor: (root) => {
			// The rendered markdown must live in a component tied to this section.
			const child = new MarkdownRenderChild(root);
			ctx.addChild(child);
			return child;
		},
		footerActions: (parent, block, problemTexts) => {
			addEditButton(parent, plugin, block, ctx, el, problemTexts);
		},
	});
}

/**
 * Open the editor for this card.
 *
 * The location is resolved on click: the element is attached by then, which is
 * what Obsidian needs to answer getSectionInfo.
 */
function addEditButton(
	parent: HTMLElement,
	plugin: CardKitPlugin,
	block: CardBlock,
	ctx: MarkdownPostProcessorContext,
	el: HTMLElement,
	problems: readonly string[],
): void {
	const button = parent.createEl('button', { cls: 'card-kit-btn' });
	setIcon(button.createSpan({ cls: 'card-kit-btn-icon' }), 'pencil');
	button.createSpan({ text: '编辑' });
	button.addEventListener('click', () => {
		const location = locateCardBlock(plugin.app.vault, ctx, el);
		if (location === null) {
			new Notice('无法定位代码块位置，请重新打开这篇笔记再试');
			return;
		}
		new CardEditModal(plugin.app, {
			block: block,
			problems: problems,
			save: (newInner) => saveCardInner(plugin.app, location, block.source, newInner),
		}).open();
	});
}
