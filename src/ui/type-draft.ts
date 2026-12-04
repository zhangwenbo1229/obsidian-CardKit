import { validateCardTypes } from '../core/card-types';
import { parseEndpoints } from '../core/endpoint-parser';
import { DEFAULT_TYPE_OPTIONS } from '../core/types';
import type { CardTypeDefaults, CardTypeDefinition } from '../core/types';

/**
 * A card type while the designer is editing it.
 *
 * Plain text and booleans, so every widget binds straight to a field and the
 * whole thing stays testable without a DOM. Converting to and from
 * {@link CardTypeDefinition} lives here too, which is what makes the designer's
 * validation and dirty check pure functions.
 */
export interface TypeDraft {
	id: string;
	name: string;
	aliases: string[];
	icon: string;
	accent: string;
	scope: string;
	language: string;
	description: string;
	notes: boolean;
	copy: boolean;
	skeleton: string;
}

/** Aliases: trimmed, lower cased, no empties, no duplicates, order kept. */
export function normalizeAliases(aliases: readonly string[]): string[] {
	const seen = new Set<string>();
	const result: string[] = [];
	for (const alias of aliases) {
		const value = alias.trim().toLowerCase();
		if (value === '' || seen.has(value)) continue;
		seen.add(value);
		result.push(value);
	}
	return result;
}

/** What the reader typed into the alias field. */
export function parseAliases(text: string): string[] {
	return normalizeAliases(text.split(/[,，\s]+/));
}

/** First fence language that is not taken by an existing type or alias. */
export function nextFreeTypeId(types: readonly CardTypeDefinition[]): string {
	const taken = new Set<string>();
	for (const type of types) {
		taken.add(type.id);
		for (const alias of type.aliases) taken.add(alias);
	}
	if (!taken.has('newtype')) return 'newtype';
	let serial = 2;
	while (taken.has('newtype-' + String(serial))) serial += 1;
	return 'newtype-' + String(serial);
}

export function emptyDraft(types: readonly CardTypeDefinition[]): TypeDraft {
	return {
		id: nextFreeTypeId(types),
		name: '',
		aliases: [],
		icon: '',
		accent: '',
		scope: '',
		language: '',
		description: '',
		notes: DEFAULT_TYPE_OPTIONS.notes,
		copy: DEFAULT_TYPE_OPTIONS.copy,
		skeleton: '',
	};
}

export function draftFromDefinition(definition: CardTypeDefinition): TypeDraft {
	return {
		id: definition.id,
		name: definition.name,
		aliases: definition.aliases.slice(),
		icon: definition.icon,
		accent: definition.accent,
		scope: definition.defaults.scope ?? '',
		language: definition.defaults.language ?? '',
		description: definition.defaults.description ?? '',
		notes: definition.options.notes,
		copy: definition.options.copy,
		skeleton: definition.skeleton,
	};
}

export function definitionFromDraft(draft: TypeDraft): CardTypeDefinition {
	const id = draft.id.trim().toLowerCase();
	const name = draft.name.trim();
	const defaults: CardTypeDefaults = {};
	if (draft.scope.trim() !== '') defaults.scope = oneLine(draft.scope);
	if (draft.language.trim() !== '') defaults.language = oneLine(draft.language);
	if (draft.description.trim() !== '') defaults.description = oneLine(draft.description);
	return {
		id: id,
		name: name === '' ? id : oneLine(name),
		aliases: normalizeAliases(draft.aliases),
		defaults: defaults,
		options: { notes: draft.notes, copy: draft.copy },
		skeleton: draft.skeleton.trim(),
		icon: draft.icon.trim().toLowerCase(),
		accent: draft.accent.trim(),
	};
}

/**
 * Problems of this draft alone.
 *
 * The other types are passed in so collisions (same id or alias) surface with
 * the same wording as the JSON import, instead of being reinvented here.
 */
export function validateDraft(draft: TypeDraft, others: readonly CardTypeDefinition[]): string[] {
	const candidate = definitionFromDraft(draft);
	const prefix = '第 ' + String(others.length + 1) + ' 项：';
	const problems: string[] = [];
	for (const problem of validateCardTypes([...others, candidate]).problems) {
		if (problem.startsWith(prefix)) problems.push(problem.slice(prefix.length));
	}
	return problems;
}

/**
 * A block that shows what the type looks like. Always parseable: the fallbacks
 * exist so the preview never carries a problem badge of its own.
 */
export function buildPreviewSource(draft: TypeDraft): string {
	const name = oneLine(draft.name) === '' ? '示例卡片' : oneLine(draft.name);
	const description =
		oneLine(draft.description) === ''
			? '这一行是预览用的说明，支持 **加粗** 与 `行内代码`。'
			: oneLine(draft.description);
	const scope = oneLine(draft.scope) === '' ? 'web' : oneLine(draft.scope);
	const language = oneLine(draft.language) === '' ? 'plaintext' : oneLine(draft.language);
	const body =
		draft.skeleton.trim() === ''
			? '这里是正文；左侧「骨架正文」里写什么，这里就预览什么。'
			: draft.skeleton.trim();
	return [
		'---',
		'step: 1',
		'title: ' + name,
		'description: ' + description,
		'scope: ' + scope,
		'language: ' + language,
		'tags: [示例, 预览]',
		'notes:',
		'  - kind: 参数',
		'    token: --demo',
		'    note: 预览用注解（映射式）',
		'  - 简写 | -x | 预览用注解（简写式）',
		'---',
		body,
	].join('\n');
}

/**
 * What the endpoint type previews.
 *
 * Endpoint blocks carry JSON, so the skeleton is the sample when it parses and a
 * built in example is used otherwise - the preview always has something to show.
 */
export function buildEndpointPreviewSource(draft: TypeDraft): string {
	const skeleton = draft.skeleton.trim();
	if (skeleton !== '' && parseEndpoints(skeleton).endpoints.length > 0) return skeleton;
	return [
		'[',
		'  {',
		'    "method": "GET",',
		'    "endpoint": "https://api.example.com/v1/health",',
		'    "responseBody": "{\\"ok\\": true}",',
		'    "responseType": "json"',
		'  }',
		']',
	].join('\n');
}

/** Everything that ends up in data.json, in a fixed order. */
export function draftSignature(draft: TypeDraft): string {
	const definition = definitionFromDraft(draft);
	return JSON.stringify([
		definition.id,
		definition.name,
		definition.aliases,
		definition.icon,
		definition.accent,
		definition.defaults.scope ?? '',
		definition.defaults.language ?? '',
		definition.defaults.description ?? '',
		definition.options.notes,
		definition.options.copy,
		definition.skeleton,
	]);
}

/** One line summary for the settings list. */
export function typeSummary(type: CardTypeDefinition): string {
	const parts: string[] = [type.id];
	if (type.aliases.length > 0) parts.push('别名 ' + type.aliases.join('、'));
	parts.push(type.options.notes ? '注解开' : '注解关');
	parts.push(type.options.copy ? '复制开' : '复制关');
	const parts2: string[] = [];
	if (type.defaults.language !== undefined) parts2.push(type.defaults.language);
	if (type.defaults.scope !== undefined) parts2.push(type.defaults.scope);
	if (parts2.length > 0) parts.push(parts2.join(' / '));
	return parts.join(' · ');
}

/**
 * A copy of a type under a free id.
 *
 * Aliases are dropped on purpose: they belong to the original and would collide
 * the moment both exist.
 */
export function duplicateType(
	type: CardTypeDefinition,
	types: readonly CardTypeDefinition[],
): CardTypeDefinition {
	const taken = new Set<string>();
	for (const other of types) {
		taken.add(other.id);
		for (const alias of other.aliases) taken.add(alias);
	}
	let id = type.id + '-copy';
	let serial = 2;
	while (taken.has(id)) {
		id = type.id + '-copy-' + String(serial);
		serial += 1;
	}
	return {
		id: id,
		name: type.name + ' 副本',
		aliases: [],
		defaults: { ...type.defaults },
		options: { notes: type.options.notes, copy: type.options.copy },
		skeleton: type.skeleton,
		icon: type.icon,
		accent: type.accent,
	};
}

/** Whether saving this draft would change anything. */
export function isDraftDirty(draft: TypeDraft, original: CardTypeDefinition | null): boolean {
	if (original === null) return true;
	return draftSignature(draft) !== draftSignature(draftFromDefinition(original));
}

/** Header fields are single line values. */
function oneLine(value: string): string {
	return value.replace(/\s+/g, ' ').trim();
}
