import typescriptEslint from "typescript-eslint";

export default [{
    files: ["**/*.ts"],
}, {
    plugins: {
        "@typescript-eslint": typescriptEslint.plugin,
    },

    languageOptions: {
        parser: typescriptEslint.parser,
        ecmaVersion: 2022,
        sourceType: "module",
    },

    rules: {
        "@typescript-eslint/naming-convention": ["warn", {
            selector: "import",
            format: ["camelCase", "PascalCase"],
        }],

        curly: "warn",
        eqeqeq: "warn",
        "no-throw-literal": "warn",
        semi: "warn",
    },
}, {
    files: ["src/webview/**/*.ts"],
    rules: {
        "no-restricted-properties": ["error",
            { property: "innerHTML", message: "Use textContent and DOM APIs; innerHTML is forbidden in webviews." },
            { property: "outerHTML", message: "Use DOM APIs; outerHTML is forbidden in webviews." },
            { property: "insertAdjacentHTML", message: "Use DOM APIs; insertAdjacentHTML is forbidden in webviews." },
            { property: "srcdoc", message: "srcdoc is forbidden in webviews." },
            { property: "createContextualFragment", message: "createContextualFragment is forbidden in webviews." },
            { object: "document", property: "write", message: "document.write is forbidden in webviews." },
        ],
        "no-restricted-syntax": ["error",
            { selector: "CallExpression[callee.name='eval']", message: "eval is forbidden in webviews." },
            { selector: "NewExpression[callee.name='Function']", message: "Function constructor is forbidden in webviews." },
            { selector: "CallExpression[callee.name='Function']", message: "Function constructor is forbidden in webviews." },
            { selector: "CallExpression[callee.object.name='window'][callee.property.name='open']", message: "window.open is forbidden in webviews." },
            { selector: "AssignmentExpression[left.name='location']", message: "location assignment is forbidden in webviews." },
            { selector: "AssignmentExpression[left.object.name='location']", message: "location property assignment is forbidden in webviews." },
            { selector: "AssignmentExpression[left.object.name='window'][left.property.name='location']", message: "window.location assignment is forbidden in webviews." },
            { selector: "AssignmentExpression[left.object.object.name='window'][left.object.property.name='location']", message: "window.location property assignment is forbidden in webviews." },
            { selector: "AssignmentExpression[left.object.name='document'][left.property.name='location']", message: "document.location assignment is forbidden in webviews." },
            { selector: "AssignmentExpression[left.object.object.name='document'][left.object.property.name='location']", message: "document.location property assignment is forbidden in webviews." },
            { selector: "CallExpression[callee.object.name='location'][callee.property.name=/^(assign|replace)$/]", message: "location navigation calls are forbidden in webviews." },
            { selector: "CallExpression[callee.object.object.name='window'][callee.object.property.name='location'][callee.property.name=/^(assign|replace)$/]", message: "window.location navigation calls are forbidden in webviews." },
            { selector: "CallExpression[callee.object.object.name='document'][callee.object.property.name='location'][callee.property.name=/^(assign|replace)$/]", message: "document.location navigation calls are forbidden in webviews." },
            { selector: "Literal[value=/^\\s*javascript:/i]", message: "javascript: URLs are forbidden in webviews." },
            { selector: "TemplateElement[value.raw=/^\\s*javascript:/i]", message: "javascript: template URLs are forbidden in webviews." },
        ],
    },
}];