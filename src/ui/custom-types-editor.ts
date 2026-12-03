import { Notice, setIcon } from 'obsidian';
import type { CardTypeDefinition } from '../core/types';
import { duplicateType, typeSummary } from './type-draft';

export interface CustomTypesEditorHost {
	readonly types: readonly CardTypeDefinition[];
	/** Persist the new list and re-register processors and commands. */
	update(next: CardTypeDefinition[]): Promise<void>;
	/** Re-render the settings page. */
	refresh(): void;
	/** Open the graphical designer for one type; null creates a new one. */
	openDesigner(index: number | null): void;
}

/**
 * The custom type list on the settings page.
 *
 * A summary list on purpose: field editing belongs to the designer, where the
 * effect is visible while typing. Each row keeps the three actions that still
 * make sense here - edit, duplicate, delete.
 */
export function renderCustomTypesEditor(
	container: HTMLElement,
	host: CustomTypesEditorHost,
): void {
	const apply = (next: CardTypeDefinition[]): Promise<void> =>
		host.update(next).catch((error: unknown) => {
			console.error('CardKit: 保存自定义类型失败', error);
			new Notice('保存失败：' + (error instanceof Error ? error.message : String(error)));
		});

	if (host.types.length === 0) {
		container.createDiv({
			cls: 'card-kit-hint',
			text: '还没有自定义类型：点下面的「打开设计器」新建一个。',
		});
	}

	const list = container.createDiv({ cls: 'card-kit-type-list' });
	for (let index = 0; index < host.types.length; index += 1) {
		const type = host.types[index];
		if (type === undefined) continue;
		renderTypeRow(list, host, apply, index, type);
	}

	const footer = container.createDiv({ cls: 'card-kit-type-footer' });
	const create = footer.createEl('button', { cls: 'mod-cta', text: '打开设计器' });
	create.addEventListener('click', () => {
		host.openDesigner(null);
	});
}

function renderTypeRow(
	list: HTMLElement,
	host: CustomTypesEditorHost,
	apply: (next: CardTypeDefinition[]) => Promise<void>,
	index: number,
	type: CardTypeDefinition,
): void {
	const row = list.createDiv({ cls: 'card-kit-type-card' });

	const icon = row.createDiv({ cls: 'card-kit-type-icon' });
	setIcon(icon, type.icon === '' ? 'square' : type.icon);
	icon.setAttribute('aria-label', type.icon === '' ? '未设置图标' : type.icon);

	const main = row.createDiv({ cls: 'card-kit-type-main' });
	main.createDiv({ cls: 'card-kit-type-name', text: type.name === '' ? type.id : type.name });
	main.createDiv({ cls: 'card-kit-type-meta', text: typeSummary(type) });

	const actions = row.createDiv({ cls: 'card-kit-type-actions' });

	const edit = actions.createEl('button', { text: '编辑' });
	edit.addEventListener('click', () => {
		host.openDesigner(index);
	});

	const copy = actions.createEl('button', { text: '复制' });
	copy.addEventListener('click', () => {
		const next = host.types.slice();
		next.push(duplicateType(type, host.types));
		void apply(next).then(() => {
			host.refresh();
		});
	});

	const remove = actions.createEl('button', { text: '删除' });
	remove.addEventListener('click', () => {
		if (remove.textContent === '删除') {
			// First click arms it; a second one within a few seconds deletes.
			remove.setText('确认删除');
			remove.addClass('mod-warning');
			window.setTimeout(() => {
				if (remove.textContent === '确认删除') {
					remove.setText('删除');
					remove.removeClass('mod-warning');
				}
			}, 4000);
			return;
		}
		const next = host.types.slice();
		next.splice(index, 1);
		void apply(next).then(() => {
			host.refresh();
		});
	});
}
