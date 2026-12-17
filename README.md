# AI Provider for WebLLM

> Run a large language model **inside the browser** — no API key, no cloud, no per-token cost — and use it as a first-class AI Provider for the WordPress AI Client.

[![License: GPL v2](https://img.shields.io/badge/License-GPLv2-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-0.1.0-green.svg)](CHANGELOG.md)
[![Requires PHP](https://img.shields.io/badge/PHP-7.4%2B-8892bf.svg)](plugin.php)
[![Requires WordPress](https://img.shields.io/badge/WordPress-7.0%2B-21759b.svg)](plugin.php)

[![Try it on WordPress Playground](https://img.shields.io/badge/Try_it_on-WordPress_Playground-3858e9?style=for-the-badge&logo=wordpress&logoColor=white)](https://playground.wordpress.net/?blueprint-url=https://raw.githubusercontent.com/ProgressPlanner/ai-provider-for-webllm/main/playground/blueprint.json)

The button opens a throwaway WordPress with the plugin active, so you can look around the settings. To generate text in Playground, use the [host page](#running-in-wordpress-playground).

AI Provider for WebLLM registers [WebLLM](https://github.com/mlc-ai/web-llm) as a **client-side** provider for the [WordPress AI Client](https://github.com/WordPress/php-ai-client). The model runs in the visitor's browser, either a WebLLM model via WebGPU or [the browser's own built-in model](#the-browsers-built-in-model), so text generation is private by default and costs nothing per request — there is no server or third-party API in the loop.

## Why use it

- **No API key, no bill.** Inference happens on the user's own device. Nothing is sent to a cloud provider.
- **Private by design.** Prompts and completions never leave the browser.
- **Works with the browser's built-in model.** Use Gemini Nano in desktop Chrome, with no WebGPU and no WebLLM download.
- **A real AI Client provider.** It shows up in **Settings → AI** (Connectors) like any other provider, so existing AI Client code can target it.
- **Optional server-side bridge.** An open wp-admin tab can act as a worker, letting PHP-initiated generation run in that browser.

## Requirements

- WordPress 7.0 or newer (the AI Client ships with WordPress 7.0)
- PHP 7.4 or newer
- The **WordPress AI Client** (`WordPress\AiClient`) must be available — it ships with WordPress 7.0. Without it the provider registers nothing and stays dormant.
- For WebLLM models: a browser with **WebGPU** support (recent Chrome is the most reliable).
- For the browser's built-in model: desktop Chrome, or Edge with the Prompt API flag on. WebGPU is not needed.
- A **secure context** — the site must be served over HTTPS or `localhost`. Browsers disable both WebGPU and the Prompt API on plain-HTTP origins.

## Installation

1. Download or clone this repository into `wp-content/plugins/ai-provider-for-webllm`.
2. Activate **AI Provider for WebLLM** from the Plugins screen.
3. Make sure a plugin or feature providing the WordPress AI Client is also active.

```bash
cd wp-content/plugins
git clone https://github.com/ProgressPlanner/ai-provider-for-webllm.git
```

## Quick start

1. Go to **Settings → WebLLM**.
2. Pick a model. **Browser built-in model** is listed first. The rest of the list loads live from WebLLM's own catalogue, ordered by size — smaller models download faster and use less memory.
3. Save. The first generation with a WebLLM model downloads it once and caches it in the browser. If the built-in model still needs downloading, use the **Download** button on the settings page.

That's it. Anywhere the AI Client is used in the browser, WebLLM is now a selectable provider.

## How it works

WebLLM is a **client-side** provider, which makes it different from cloud providers:

- The PHP classes here only **describe** the provider and its models so the AI Client and the **Settings → AI** Connectors screen recognise it. They never call an API.
- Actual inference runs in the browser, through WebLLM's WebGPU runtime or the browser's Prompt API (see `assets/js`).
- The provider declares an `api_key` auth method only because core's Connectors screen surfaces credential-based connectors. The key is hardcoded to a sentinel (`not-needed`), so users are never asked for one.

### The browser's built-in model

Instead of a WebLLM model you can pick **Browser built-in model** at the top of the model list. Jobs then run on the language model that ships with the browser, through the [Prompt API](https://developer.chrome.com/docs/ai/prompt-api) (`LanguageModel`): Gemini Nano in desktop Chrome, and Aion Instruct in Edge (a developer preview behind a flag). It needs no WebGPU and nothing is downloaded from WebLLM's CDN; the browser manages the model. If the browser has not downloaded it yet, the settings page shows a **Download** button (the Prompt API only starts a download from a click).

The Prompt API is more limited than WebLLM's OpenAI-compatible API, so the engine fills the gaps:

- `max_tokens` and stop sequences are enforced by streaming the reply and cutting it off (token counts are estimated at about four characters per token).
- `temperature` is mapped to the closest `samplingMode`, because web pages cannot set it directly. `top_p` is not supported.
- JSON output uses the Prompt API's `responseConstraint` with your schema.

Safari and Firefox do not offer a built-in model to web pages.

<details>
<summary><strong>Optional: server-side generation via the browser bridge</strong></summary>

PHP cannot push work to a browser, so the plugin ships an opt-in bridge for PHP-initiated generation:

1. Enable **In-browser worker** on **Settings → WebLLM**.
2. Keep a wp-admin tab open. It downloads the selected model (once, then cached) and polls for jobs.
3. When PHP requests a generation, the job is queued in a database table; the worker tab claims it, runs the model, and posts the result back over REST.

This only works while a worker tab with the model loaded is connected. The provider reports itself as configured only while such a worker has checked in recently, so without one the AI Client falls back to another configured provider instead of choosing WebLLM. There is **no headless path**: cron and WP-CLI have no browser, so when WebLLM is the only provider, server-initiated generation fails loudly if no worker is available. PHP also blocks while waiting for the browser to answer (up to the timeout), so prefer browser-initiated use where you can.

Two filters tune the bridge:

```php
// Capability required to operate the worker. Default: manage_options.
add_filter( 'ai_provider_webllm_worker_capability', fn() => 'edit_posts' );

// Force the provider on or off. Default: true only while a ready worker is connected.
add_filter( 'ai_provider_webllm_available', '__return_false' );

// Seconds PHP waits for a worker result before timing out. Default: 120.
add_filter( 'ai_provider_webllm_timeout', fn() => 60 );
```

</details>

## Running in WordPress Playground

In [WordPress Playground](https://wordpress.org/playground/), PHP runs in the browser, so it can hand a job to JavaScript directly: php-wasm's `post_message_to_js()` sends a message and waits for the reply. The plugin uses this whenever a page that embeds Playground answers its messages, with no worker tab, jobs table or polling.

`playground/index.html` is such a page. It boots Playground, installs the plugin, and runs the model itself: the browser's built-in model, or a WebLLM model over WebGPU. It has to be the host page that runs the model, because PHP runs in a Web Worker and, on playground.wordpress.net, WordPress's pages load from a separate origin that the Prompt API is not delegated to.

Serve the repository root over HTTP (localhost works) and open the page:

```bash
python3 -m http.server 8765
# http://localhost:8765/playground/index.html
```

URL parameters: `model` (default `browser-builtin`), `plugin-zip` (a zip to install, fetched by the page), or `repo` and `ref` (a git repository and branch to install from; default this repository's `main`). The **Run through PHP** button sends a prompt through `wp_ai_client_prompt()` in Playground's PHP, which calls back into the page.

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) for development setup, coding standards, and the pull request process. By participating you agree to our [Code of Conduct](CODE_OF_CONDUCT.md).

## Support

For help, see [SUPPORT.md](SUPPORT.md). To report a security issue, follow [SECURITY.md](SECURITY.md) — please do not open a public issue for vulnerabilities.

## License

GPL-2.0-or-later. See [LICENSE](LICENSE).
