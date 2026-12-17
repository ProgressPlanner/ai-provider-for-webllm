# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **Browser built-in model** option: runs jobs on the browser's own model through the Prompt API (`LanguageModel`: Gemini Nano in Chrome, Aion Instruct in Edge), with no WebGPU or WebLLM download. The settings page shows whether the browser has it and offers a Download button. `max_tokens` and stop sequences are emulated by cutting off the streamed reply, and `temperature` maps to the nearest `samplingMode`.

- **WordPress Playground support**: when the page embedding Playground answers `post_message_to_js()` messages, PHP hands jobs to it directly and gets the completion back synchronously, with no worker tab or jobs table. `playground/index.html` is a ready-made host page that boots Playground, installs the plugin and runs the built-in or a WebLLM model.

### Fixed
- The provider now reports itself as configured only while a worker has the selected model loaded and has checked in recently. Before, it always reported configured, so the AI Client could pick it with no worker connected and then fail instead of falling back to another provider. The `ai_provider_webllm_available` filter still overrides the result.
- A job that waited more than 30 seconds to be claimed could fail with "disconnected" even though the worker was alive, because the wait loop read the worker heartbeat through the options cache and never saw updates. The heartbeat is now read straight from the database.

## [0.1.0]

### Added
- Registers WebLLM as a client-side AI Provider, so it appears in the WordPress AI Client and the Settings → AI Connectors screen, with inference running in the browser via WebGPU.
- **Settings → WebLLM** admin page for selecting the active model. The model list is loaded live from WebLLM's own catalogue in the browser and ordered by size.
- Optional **in-browser worker** bridge: an open wp-admin tab can run the model and serve PHP-initiated generation requests via a REST poll/result loop and a jobs table, with model-scoped jobs, claim-token integrity, and a liveness heartbeat.
- `ai_provider_webllm_worker_capability` and `ai_provider_webllm_timeout` filters to control the worker capability and the PHP wait timeout.

[Unreleased]: https://github.com/ProgressPlanner/ai-provider-for-webllm/compare/0.1.0...HEAD
[0.1.0]: https://github.com/ProgressPlanner/ai-provider-for-webllm/releases/tag/0.1.0
