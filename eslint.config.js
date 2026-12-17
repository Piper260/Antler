module.exports = [
    {
        ignores: ["dist/**", "node_modules/**", "coverage/**"]
    },
    {
        files: ["**/*.js"],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: "commonjs",
            globals: {
                window: "readonly",
                document: "readonly",
                console: "readonly",
                module: "readonly",
                require: "readonly",
                process: "readonly",
                __dirname: "readonly",
                setTimeout: "readonly",
                clearTimeout: "readonly",
                setInterval: "readonly",
                clearInterval: "readonly",
                fetch: "readonly",
                Buffer: "readonly",
                AbortController: "readonly",
                AbortSignal: "readonly",
                Blob: "readonly",
                CSS: "readonly",
                TextDecoder: "readonly",
                URL: "readonly",
                IntersectionObserver: "readonly",
                alert: "readonly",
                confirm: "readonly",
                localStorage: "readonly",
                navigator: "readonly",
                performance: "readonly",
                requestAnimationFrame: "readonly",
                cancelAnimationFrame: "readonly",
                URLSearchParams: "readonly",
                setImmediate: "readonly",
                WebSocket: "readonly",
                FormData: "readonly"
            }
        },
        rules: {
            // Unused parameters are left alone: they often document a
            // handler's signature (event, error).
            "no-unused-vars": ["warn", { args: "none", ignoreRestSiblings: true, destructuredArrayIgnorePattern: "^_" }],
            "no-undef": "warn"
        }
    },
    {
        files: ["src/renderer/**/*.js"],
        languageOptions: {
            sourceType: "module",
            globals: {
                ResizeObserver: "readonly",
                MutationObserver: "readonly",
                createImageBitmap: "readonly",
                getComputedStyle: "readonly",
                Image: "readonly",
                File: "readonly",
                Node: "readonly",
                prompt: "readonly",
                self: "readonly",
                // Classic scripts loaded by index.html before the code that uses them.
                BaseTool: "readonly",
                mixMethods: "readonly",
                AppPageTemplates: "readonly",
                AppInfoPages: "readonly",
                AppSettingsPage: "readonly",
                AppModels: "readonly",
                AppUpdates: "readonly",
                AppLibraries: "readonly",
                AppAiAccess: "readonly",
                AntlerSites: "readonly"
            }
        },
        rules: {
            // The App* mixins are picked up by app.js through the page, not an import.
            "no-unused-vars": ["warn", { args: "none", ignoreRestSiblings: true, destructuredArrayIgnorePattern: "^_", varsIgnorePattern: "^App[A-Z]" }]
        }
    }
];
