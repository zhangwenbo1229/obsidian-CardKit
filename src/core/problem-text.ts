import type { CardProblem } from './types';

/**
 * Message for one parse problem.
 *
 * `sectionStartLine` is the 0-based line of the block's opening fence in the
 * file, or null when the render has no section info (the designer preview) -
 * then the line inside the block is used instead.
 */
export function formatProblem(problem: CardProblem, sectionStartLine: number | null): string {
	if (problem.line === null) return problem.message;
	const line = sectionStartLine === null ? problem.line + 1 : sectionStartLine + problem.line + 2;
	return '第 ' + String(line) + ' 行：' + problem.message;
}
