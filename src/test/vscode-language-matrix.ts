/**
 * Fixed audit fixture: VS Code 1.151.0 built-in language identifiers against vocabulary v2.
 *
 * - `extension`: contributed in VS Code 1.151.0 extension package manifests (`contributes.languages`).
 * - `core`: identifiers the editor core assigns (notebook, scminput) plus plaintext.
 *
 * `vocabulary`: `hit` (canonical or alias), `non-language` (collapses to Other), `unmapped`.
 * `bucket`: the local display bucket (server mirror plus the isolated VS Code display map).
 * Maintained by hand; regenerate with the audit script when the VS Code baseline changes.
 */

export type MatrixVocabularyStatus = 'hit' | 'non-language' | 'unmapped';
export type MatrixSource = 'extension' | 'core';

export interface VscodeLanguageMatrixEntry {
	readonly id: string;
	readonly vocabulary: MatrixVocabularyStatus;
	readonly bucket: string;
	readonly source: MatrixSource;
}

export const VSCODE_LANGUAGE_MATRIX: readonly VscodeLanguageMatrixEntry[] = [
	{ id: 'bat', vocabulary: 'hit', bucket: 'Batchfile', source: 'extension' },
	{ id: 'bibtex', vocabulary: 'hit', bucket: 'BibTeX', source: 'extension' },
	{ id: 'c', vocabulary: 'hit', bucket: 'C', source: 'extension' },
	{ id: 'chatagent', vocabulary: 'non-language', bucket: 'Other', source: 'extension' },
	{ id: 'clojure', vocabulary: 'hit', bucket: 'Clojure', source: 'extension' },
	{ id: 'coffeescript', vocabulary: 'hit', bucket: 'CoffeeScript', source: 'extension' },
	{ id: 'cpp', vocabulary: 'hit', bucket: 'C++', source: 'extension' },
	{ id: 'cpp_embedded_latex', vocabulary: 'non-language', bucket: 'Other', source: 'extension' },
	{ id: 'csharp', vocabulary: 'hit', bucket: 'C#', source: 'extension' },
	{ id: 'css', vocabulary: 'hit', bucket: 'CSS', source: 'extension' },
	{ id: 'cuda-cpp', vocabulary: 'hit', bucket: 'Cuda', source: 'extension' },
	{ id: 'dart', vocabulary: 'hit', bucket: 'Dart', source: 'extension' },
	{ id: 'diff', vocabulary: 'hit', bucket: 'Diff', source: 'extension' },
	{ id: 'dockercompose', vocabulary: 'hit', bucket: 'Docker Compose', source: 'extension' },
	{ id: 'dockerfile', vocabulary: 'hit', bucket: 'Dockerfile', source: 'extension' },
	{ id: 'dotenv', vocabulary: 'hit', bucket: 'Dotenv', source: 'extension' },
	{ id: 'fsharp', vocabulary: 'hit', bucket: 'F#', source: 'extension' },
	{ id: 'git-commit', vocabulary: 'non-language', bucket: 'Other', source: 'extension' },
	{ id: 'git-rebase', vocabulary: 'non-language', bucket: 'Other', source: 'extension' },
	{ id: 'go', vocabulary: 'hit', bucket: 'Go', source: 'extension' },
	{ id: 'groovy', vocabulary: 'hit', bucket: 'Groovy', source: 'extension' },
	{ id: 'handlebars', vocabulary: 'hit', bucket: 'Handlebars', source: 'extension' },
	{ id: 'hlsl', vocabulary: 'hit', bucket: 'HLSL', source: 'extension' },
	{ id: 'html', vocabulary: 'hit', bucket: 'HTML', source: 'extension' },
	{ id: 'ignore', vocabulary: 'hit', bucket: 'Ignore List', source: 'extension' },
	{ id: 'ini', vocabulary: 'hit', bucket: 'INI', source: 'extension' },
	{ id: 'instructions', vocabulary: 'non-language', bucket: 'Other', source: 'extension' },
	{ id: 'jade', vocabulary: 'hit', bucket: 'Pug', source: 'extension' },
	{ id: 'java', vocabulary: 'hit', bucket: 'Java', source: 'extension' },
	{ id: 'javascript', vocabulary: 'hit', bucket: 'JavaScript', source: 'extension' },
	{ id: 'javascriptreact', vocabulary: 'hit', bucket: 'JavaScript', source: 'extension' },
	{ id: 'json', vocabulary: 'hit', bucket: 'JSON', source: 'extension' },
	{ id: 'jsonc', vocabulary: 'hit', bucket: 'JSON with Comments', source: 'extension' },
	{ id: 'jsonl', vocabulary: 'hit', bucket: 'JSON', source: 'extension' },
	{ id: 'jsx-tags', vocabulary: 'non-language', bucket: 'Other', source: 'extension' },
	{ id: 'julia', vocabulary: 'hit', bucket: 'Julia', source: 'extension' },
	{ id: 'juliamarkdown', vocabulary: 'hit', bucket: 'Julia Markdown', source: 'extension' },
	{ id: 'latex', vocabulary: 'hit', bucket: 'TeX', source: 'extension' },
	{ id: 'less', vocabulary: 'hit', bucket: 'Less', source: 'extension' },
	{ id: 'log', vocabulary: 'hit', bucket: 'Log', source: 'extension' },
	{ id: 'lua', vocabulary: 'hit', bucket: 'Lua', source: 'extension' },
	{ id: 'makefile', vocabulary: 'hit', bucket: 'Makefile', source: 'extension' },
	{ id: 'markdown', vocabulary: 'hit', bucket: 'Markdown', source: 'extension' },
	{ id: 'markdown-math', vocabulary: 'non-language', bucket: 'Other', source: 'extension' },
	{ id: 'markdown_latex_combined', vocabulary: 'non-language', bucket: 'Other', source: 'extension' },
	{ id: 'notebook', vocabulary: 'unmapped', bucket: 'Other', source: 'core' },
	{ id: 'objective-c', vocabulary: 'hit', bucket: 'Objective-C', source: 'extension' },
	{ id: 'objective-cpp', vocabulary: 'hit', bucket: 'Objective-C++', source: 'extension' },
	{ id: 'perl', vocabulary: 'hit', bucket: 'Perl', source: 'extension' },
	{ id: 'php', vocabulary: 'hit', bucket: 'PHP', source: 'extension' },
	{ id: 'plaintext', vocabulary: 'unmapped', bucket: 'Text', source: 'core' },
	{ id: 'powershell', vocabulary: 'hit', bucket: 'PowerShell', source: 'extension' },
	{ id: 'prompt', vocabulary: 'non-language', bucket: 'Other', source: 'extension' },
	{ id: 'properties', vocabulary: 'hit', bucket: 'Java Properties', source: 'extension' },
	{ id: 'python', vocabulary: 'hit', bucket: 'Python', source: 'extension' },
	{ id: 'r', vocabulary: 'hit', bucket: 'R', source: 'extension' },
	{ id: 'raku', vocabulary: 'hit', bucket: 'Raku', source: 'extension' },
	{ id: 'razor', vocabulary: 'hit', bucket: 'HTML+Razor', source: 'extension' },
	{ id: 'restructuredtext', vocabulary: 'hit', bucket: 'reStructuredText', source: 'extension' },
	{ id: 'ruby', vocabulary: 'hit', bucket: 'Ruby', source: 'extension' },
	{ id: 'rust', vocabulary: 'hit', bucket: 'Rust', source: 'extension' },
	{ id: 'scminput', vocabulary: 'unmapped', bucket: 'Other', source: 'core' },
	{ id: 'scss', vocabulary: 'hit', bucket: 'SCSS', source: 'extension' },
	{ id: 'search-result', vocabulary: 'non-language', bucket: 'Other', source: 'extension' },
	{ id: 'shaderlab', vocabulary: 'hit', bucket: 'ShaderLab', source: 'extension' },
	{ id: 'shellscript', vocabulary: 'hit', bucket: 'Shell', source: 'extension' },
	{ id: 'skill', vocabulary: 'non-language', bucket: 'Other', source: 'extension' },
	{ id: 'snippets', vocabulary: 'non-language', bucket: 'Other', source: 'extension' },
	{ id: 'sql', vocabulary: 'hit', bucket: 'SQL', source: 'extension' },
	{ id: 'swift', vocabulary: 'hit', bucket: 'Swift', source: 'extension' },
	{ id: 'tex', vocabulary: 'hit', bucket: 'TeX', source: 'extension' },
	{ id: 'typescript', vocabulary: 'hit', bucket: 'TypeScript', source: 'extension' },
	{ id: 'typescriptreact', vocabulary: 'hit', bucket: 'TSX', source: 'extension' },
	{ id: 'vb', vocabulary: 'hit', bucket: 'Visual Basic .NET', source: 'extension' },
	{ id: 'wat', vocabulary: 'hit', bucket: 'WebAssembly', source: 'extension' },
	{ id: 'xml', vocabulary: 'hit', bucket: 'XML', source: 'extension' },
	{ id: 'xsl', vocabulary: 'hit', bucket: 'XSLT', source: 'extension' },
	{ id: 'yaml', vocabulary: 'hit', bucket: 'YAML', source: 'extension' },
];
