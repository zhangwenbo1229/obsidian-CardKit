import { App, Component, MarkdownRenderChild, Modal, Notice, Setting, getIconIds, setIcon } from 'obsidian';
import { ENDPOINT_LANGUAGE } from '../core/card-block';
import { renderCardView, resetRoot } from '../core/card-view';
import type { CardRenderSettings } from '../core/card-view';
import { parseEndpoints } from '../core/endpoint-parser';
import { renderEndpoints } from '../core/endpoint-renderers';
import { renderProblems } from '../core/field-renderers';
import { formatProblem } from '../core/problem-text';
import type { CardTypeDefinition } from '../core/types';
import { debounce } from './debounce';
import {
	buildEndpointPreviewSource,
	buildPreviewSource,
	definitionFromDraft,
	draftFromDefinition,
	emptyDraft,
	isDraftDirty,
	validateDraft,
} from './type-draft';
import type { TypeDraft } from './type-draft';

export interface TypeDesignerOptions {
	/** The type being edited, or null when creating one. */
	original: CardTypeDefinition | null;
	/** The other types, so id and alias collisions are caught. */
	others: readonly CardTypeDefinition[];
	settings: CardRenderSettings;
	sourcePath: string;
	save(definition: CardTypeDefinition): Promise<void>;
	/** Only offered for an existing type. */
	remove?(): Promise<void>;
}

/** Choices for the default language dropdown. */
const LANGUAGE_CHOICES: readonly string[] = [
	'bash',
	'powershell',
	'cmd',
	'python',
	'javascript',
	'typescript',
	'json',
	'yaml',
	'xml',
	'html',
	'sql',
	'markdown',
	'plaintext',
];

/** Shown before the reader searches; the search covers every registered icon. */
const QUICK_ICONS: readonly string[] = [
	'code',
	'terminal',
	'file-code',
	'braces',
	'database',
	'globe',
	'shield',
	'bug',
	'wrench',
	'zap',
	'book-open',
	'list-checks',
	'network',
	'server',
	'git-branch',
	'package',
];

const ICON_SEARCH_LIMIT = 120;

/**
 * Graphical editor for one custom card type.
 *
 * The form writes into a draft and the preview renders through the very same
 * renderCardView the notes use, so what is on the right is what the note will
 * show. Nothing is persisted until 保存.
 */
export class TypeDesignerModal extends Modal {
	private readonly options: TypeDesignerOptions;
	private readonly basis: CardTypeDefinition | null;
	private draft: TypeDraft;
	private problems: string[] = [];
	private previewChild: MarkdownRenderChild | null = null;
	private previewBody: HTMLElement | null = null;
	private problemsEl: HTMLElement | null = null;
	/** Action bar, kept outside the scrolling content so it is always reachable. */
	private footerEl: HTMLElement | null = null;
	private iconGridEl: HTMLElement | null = null;
	private iconSearch = '';
	private confirmDelete = false;
	private saving = false;
	/** Structural change: rebuild the whole dialog (icon grid, chips, delete arm). */
	private readonly rebuild = debounce(() => {
		this.renderAll();
	}, 60);
	private readonly refreshPreview = debounce(() => {
		void this.renderPreview();
	}, 150);

	constructor(app: App, options: TypeDesignerOptions) {
		super(app);
		this.options = options;
		this.basis = options.original;
		this.draft =
			options.original === null
				? emptyDraft(options.others)
				: draftFromDefinition(options.original);
	}

	onOpen(): void {
		this.titleEl.setText(
			this.basis === null
				? '新建卡片类型'
				: '卡片类型：' + (this.basis.name === '' ? this.basis.id : this.basis.name),
		);
		this.contentEl.addClass('card-kit-designer');
		// The default modal is ~560px; a form column plus a preview needs more.
		this.modalEl.addClass('card-kit-type-designer');
		this.renderAll();
		this.scope.register(['Mod'], 'Enter', () => {
			void this.save();
			return false;
		});
	}

	onClose(): void {
		this.dropPreview();
		this.footerEl = null;
		this.contentEl.empty();
	}

	private renderAll(): void {
		this.dropPreview();
		const { contentEl } = this;
		contentEl.empty();

		const grid = contentEl.createDiv({ cls: 'card-kit-designer-grid' });
		this.renderForm(grid.createDiv({ cls: 'card-kit-designer-form' }));
		this.renderPreviewPane(grid.createDiv({ cls: 'card-kit-designer-preview' }));

		this.problemsEl = contentEl.createDiv({ cls: 'card-kit-designer-problems' });
		this.updateProblems();
		if (this.footerEl !== null) {
			this.footerEl.remove();
			this.footerEl = null;
		}
		this.footerEl = this.modalEl.createDiv({ cls: 'card-kit-designer-footer' });
		this.renderFooter(this.footerEl);
		void this.renderPreview();
	}

	private renderForm(container: HTMLElement): void {
		const existing = this.basis !== null;

		const idSetting = new Setting(container)
			.setName('代码块语言')
			.setDesc(
				existing
					? this.draft.id === ENDPOINT_LANGUAGE
						? '这是内建的端点卡：块里写 JSON 数组，不是卡片包头；围栏名不能改。'
						: '已经写在笔记里了，不能改；需要新语言就新建一个类型。'
					: '小写字母开头，可含数字与短横线；这就是代码块的围栏名。',
			)
			.addText((text) =>
				text.setValue(this.draft.id).onChange((value) => {
					if (existing) return;
					this.draft.id = value.trim().toLowerCase();
					this.touch();
				}),
			);
		if (existing) idSetting.setDisabled(true);

		if (this.draft.id === ENDPOINT_LANGUAGE) {
			container.createDiv({
				cls: 'card-kit-hint',
				text: '端点卡用 JSON 描述接口，所以「默认平台 / 默认语言 / 默认说明 / 注解面板」对它不生效；图标、主色与复制开关有效。',
			});
		}

		new Setting(container).setName('显示名').addText((text) =>
			text.setPlaceholder('例如 接口调用').setValue(this.draft.name).onChange((value) => {
				this.draft.name = value;
				this.touch();
			}),
		);

		this.renderAliasField(container);
		this.renderIconField(container);

		const accentSetting = new Setting(container)
			.setName('主色')
			.setDesc('留空跟随主题；这一色值只作用于这种类型的卡片。');
		accentSetting.addColorPicker((picker) =>
			picker.setValue(this.draft.accent === '' ? '#7c3aed' : this.draft.accent).onChange((value) => {
				this.draft.accent = value;
				this.touch();
			}),
		);
		accentSetting.addExtraButton((button) =>
			button
				.setIcon('rotate-ccw')
				.setTooltip('跟随主题')
				.onClick(() => {
					this.draft.accent = '';
					this.rebuild();
				}),
		);

		new Setting(container).setName('默认平台').setDesc('块里没写 scope 时用它').addText((text) =>
			text.setPlaceholder('例如 web').setValue(this.draft.scope).onChange((value) => {
				this.draft.scope = value;
				this.touch();
			}),
		);

		new Setting(container).setName('默认语言').setDesc('块里没写 language 时用它').addDropdown((dropdown) => {
			dropdown.addOption('', '（不指定）');
			for (const choice of LANGUAGE_CHOICES) dropdown.addOption(choice, choice);
			dropdown.setValue(LANGUAGE_CHOICES.includes(this.draft.language) ? this.draft.language : '');
			dropdown.onChange((value) => {
				this.draft.language = value;
				this.touch();
			});
		});

		new Setting(container).setName('默认说明').setDesc('块里没写 description 时用它').addText((text) =>
			text.setPlaceholder('一句话说明').setValue(this.draft.description).onChange((value) => {
				this.draft.description = value;
				this.touch();
			}),
		);

		new Setting(container).setName('显示注解面板').addToggle((toggle) =>
			toggle.setValue(this.draft.notes).onChange((value) => {
				this.draft.notes = value;
				this.touch();
			}),
		);
		new Setting(container).setName('显示复制按钮').addToggle((toggle) =>
			toggle.setValue(this.draft.copy).onChange((value) => {
				this.draft.copy = value;
				this.touch();
			}),
		);

		new Setting(container)
			.setName('骨架正文')
			.setDesc('「插入骨架」命令写进新块的正文；空就用内置示例。')
			.addTextArea((area) => {
				area.inputEl.rows = 5;
				area.inputEl.addClass('card-kit-edit-input');
				area.setValue(this.draft.skeleton).onChange((value) => {
					this.draft.skeleton = value;
					this.touch();
				});
			});
	}

	private renderAliasField(container: HTMLElement): void {
		const setting = new Setting(container)
			.setName('别名')
			.setDesc('别名同样能触发这种卡片。');
		const chips = setting.controlEl.createDiv({ cls: 'card-kit-chips' });
		for (const alias of this.draft.aliases) {
			const chip = chips.createDiv({ cls: 'card-kit-chip' });
			chip.createSpan({ text: alias });
			const remove = chip.createEl('button', { cls: 'card-kit-chip-remove', text: '×' });
			remove.setAttribute('aria-label', '删除别名 ' + alias);
			remove.addEventListener('click', () => {
				this.draft.aliases = this.draft.aliases.filter((item) => item !== alias);
				this.rebuild();
			});
		}
		const input = chips.createEl('input', { type: 'text', cls: 'card-kit-chip-input' });
		input.placeholder = '输入后回车';
		input.value = '';
		input.addEventListener('keydown', (event) => {
			if (event.key !== 'Enter' && event.key !== ',' && event.key !== '，') return;
			event.preventDefault();
			this.addAlias(input.value);
			input.value = '';
		});
		input.addEventListener('blur', () => {
			if (input.value.trim() === '') return;
			this.addAlias(input.value);
			input.value = '';
		});
	}

	private addAlias(raw: string): void {
		const candidate = raw.trim().toLowerCase();
		if (candidate === '' || this.draft.aliases.includes(candidate)) return;
		this.draft.aliases = [...this.draft.aliases, candidate];
		this.rebuild();
	}

	private renderIconField(container: HTMLElement): void {
		const setting = new Setting(container).setName('图标').setDesc('Lucide 图标名，例如 code、terminal。');
		const preview = setting.controlEl.createSpan({ cls: 'card-kit-icon-current' });
		if (this.draft.icon === '') {
			preview.setText('无');
		} else {
			setIcon(preview, this.draft.icon);
			preview.setAttribute('aria-label', this.draft.icon);
		}
		setting.addText((text) =>
			text.setPlaceholder('例如 terminal').setValue(this.draft.icon).onChange((value) => {
				this.draft.icon = value.trim().toLowerCase();
				this.touch();
			}),
		);
		setting.addExtraButton((button) =>
			button.setIcon('layout-grid').setTooltip('从图标库里挑一个').onClick(() => {
				this.iconGridEl = this.iconGridEl === null ? setting.settingEl.createDiv({ cls: 'card-kit-icon-grid-wrap' }) : null;
				if (this.iconGridEl === null) return;
				this.renderIconGrid();
			}),
		);
	}

	private renderIconGrid(): void {
		const wrap = this.iconGridEl;
		if (wrap === null) return;
		wrap.empty();
		const search = wrap.createEl('input', { type: 'text', cls: 'card-kit-icon-search' });
		search.placeholder = '搜索全部图标';
		search.value = this.iconSearch;
		search.addEventListener('input', () => {
			this.iconSearch = search.value;
			const grid = wrap.querySelector('.card-kit-icon-grid');
			if (grid !== null) grid.remove();
			this.fillIconGrid(wrap);
		});
		this.fillIconGrid(wrap);
	}

	private fillIconGrid(wrap: HTMLElement): void {
		const grid = wrap.createDiv({ cls: 'card-kit-icon-grid' });
		const query = this.iconSearch.trim().toLowerCase();
		const names =
			query === ''
				? QUICK_ICONS
				: getIconIds()
						.filter((name) => name.toLowerCase().includes(query))
						.slice(0, ICON_SEARCH_LIMIT);
		if (names.length === 0) {
			grid.createDiv({ cls: 'card-kit-hint', text: '没有匹配的图标' });
			return;
		}
		for (const name of names) {
			const button = grid.createEl('button', { cls: 'card-kit-icon-button' });
			if (name === this.draft.icon) button.addClass('is-active');
			button.setAttribute('aria-label', name);
			button.setAttribute('title', name);
			setIcon(button, name);
			button.addEventListener('click', () => {
				this.draft.icon = name;
				this.rebuild();
			});
		}
	}

	private renderPreviewPane(container: HTMLElement): void {
		container.createDiv({ cls: 'card-kit-designer-label', text: '预览' });
		this.previewBody = container.createDiv({ cls: 'card-kit-designer-preview-body' });
		container.createDiv({
			cls: 'card-kit-hint',
			text: '预览用的是笔记里的同一套渲染：右边就是这张卡片将来的样子。',
		});
	}

	private renderFooter(footer: HTMLElement): void {
		if (this.options.remove !== undefined) {
			const remove = footer.createEl('button', {
				cls: this.confirmDelete ? 'mod-warning' : '',
				text: this.confirmDelete ? '再按一次删除' : '删除此类型',
			});
			remove.addEventListener('click', () => {
				if (!this.confirmDelete) {
					this.confirmDelete = true;
					this.rebuild();
					return;
				}
				void this.removeType();
			});
		}
		footer.createDiv({ cls: 'card-kit-designer-spacer' });
		const dirty = isDraftDirty(this.draft, this.basis);
		const cancel = footer.createEl('button', { text: dirty ? '放弃改动' : '关闭' });
		cancel.addEventListener('click', () => {
			this.close();
		});
		const save = footer.createEl('button', { cls: 'mod-cta', text: '保存' });
		save.addEventListener('click', () => {
			void this.save();
		});
	}

	private async removeType(): Promise<void> {
		if (this.options.remove === undefined) return;
		try {
			await this.options.remove();
			new Notice('已删除卡片类型');
			this.close();
		} catch (error) {
			console.error('CardKit: 删除卡片类型失败', error);
			new Notice('删除失败：' + (error instanceof Error ? error.message : String(error)));
		}
	}

	/** A field changed: refresh the preview and the problem list, keep focus. */
	private touch(): void {
		this.problems = validateDraft(this.draft, this.options.others);
		this.updateProblems();
		this.refreshPreview();
	}

	private updateProblems(): void {
		const el = this.problemsEl;
		if (el === null) return;
		el.empty();
		if (this.problems.length === 0) return;
		for (const problem of this.problems) {
			el.createDiv({ cls: 'card-kit-settings-problem', text: problem });
		}
	}

	private async renderPreview(): Promise<void> {
		const body = this.previewBody;
		if (body === null) return;
		this.dropPreview();
		const definition = definitionFromDraft(this.draft);
		try {
			if (definition.id === ENDPOINT_LANGUAGE) {
				await this.renderEndpointPreview(body, definition);
				return;
			}
			const settings: CardRenderSettings = {
				customTypes: [...this.options.others, definition],
				accentColor: this.options.settings.accentColor,
				notesDefaultOpen: this.options.settings.notesDefaultOpen,
				globalVariables: this.options.settings.globalVariables,
			};
			await renderCardView(
				body,
				definition.id === '' ? 'card' : definition.id,
				buildPreviewSource(this.draft),
				{
					app: this.app,
					settings: settings,
					sourcePath: this.options.sourcePath,
					sectionStartLine: null,
					componentFor: (root) => this.previewComponent(root),
				},
			);
		} catch (error) {
			console.error('CardKit: 预览渲染失败', error);
			body.createDiv({ cls: 'card-kit-hint', text: '预览渲染失败，请看控制台' });
		}
	}

	/** The endpoint type holds JSON, not a card header, so it previews its own way. */
	private async renderEndpointPreview(
		body: HTMLElement,
		definition: CardTypeDefinition,
	): Promise<void> {
		const root = resetRoot(body);
		const parsed = parseEndpoints(buildEndpointPreviewSource(this.draft));
		await renderEndpoints(root, parsed.endpoints, {
			app: this.app,
			component: this.previewComponent(root),
			sourcePath: this.options.sourcePath,
			icon: definition.icon,
			accent: definition.accent,
			copy: definition.options.copy,
		});
		renderProblems(
			root,
			parsed.problems.map((problem) => formatProblem(problem, null)),
		);
	}

	/**
	 * Lifecycle owner for one preview render.
	 *
	 * Modal is not a Component, so the markdown renderer needs one of its own; the
	 * previous one is unloaded before every redraw.
	 */
	private previewComponent(el: HTMLElement): MarkdownRenderChild {
		const child = new MarkdownRenderChild(el);
		child.load();
		this.previewChild = child;
		return child;
	}

	/** Unload the markdown component of the previous preview. */
	private dropPreview(): void {
		const child: Component | null = this.previewChild;
		this.previewChild = null;
		if (child !== null) child.unload();
	}

	private async save(): Promise<void> {
		if (this.saving) return;
		this.problems = validateDraft(this.draft, this.options.others);
		this.updateProblems();
		if (this.problems.length > 0) {
			new Notice('还有 ' + String(this.problems.length) + ' 处问题，改完再保存');
			return;
		}
		this.saving = true;
		try {
			await this.options.save(definitionFromDraft(this.draft));
			new Notice('已保存卡片类型');
			this.close();
		} catch (error) {
			console.error('CardKit: 保存卡片类型失败', error);
			new Notice('保存失败：' + (error instanceof Error ? error.message : String(error)));
		} finally {
			this.saving = false;
		}
	}
}
