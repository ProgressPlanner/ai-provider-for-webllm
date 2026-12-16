<?php

declare(strict_types=1);

namespace WordPress\WebLlmAiProvider\Bridge;

use RuntimeException;
use WordPress\WebLlmAiProvider\Models\ModelCatalog;

/**
 * Runs generation in the page that hosts WordPress Playground.
 *
 * In Playground, PHP runs in the browser, and php-wasm offers
 * `post_message_to_js()`: PHP sends a string to JavaScript and waits for the
 * reply, synchronously. If the page that embeds Playground listens with
 * `playgroundClient.onMessage()` (see playground/host.js), PHP can hand it a
 * job and get the completion straight back, with no jobs table, no worker tab
 * and no polling.
 *
 * The listener runs in the embedding page, not in WordPress's own iframe. That
 * matters for the built-in model: on playground.wordpress.net, WordPress pages
 * load from a separate origin that the Prompt API is not delegated to, so only
 * the host page can reach `LanguageModel`.
 *
 * On a normal server `post_message_to_js()` does not exist, and every method
 * here reports the bridge as unavailable.
 *
 * Messages are JSON strings: `{"type":"ai-provider-webllm","action":"ping"}`
 * and `{"type":"ai-provider-webllm","action":"complete","payload":{...}}`.
 * Replies are `{"ok":true,...}` or `{"ok":false,"error":"..."}`.
 *
 * @since 0.2.0
 */
class PlaygroundBridge
{
    /**
     * The `type` field that marks this plugin's messages to the host.
     *
     * @since 0.2.0
     *
     * @var string
     */
    public const MESSAGE_TYPE = 'ai-provider-webllm';

    /**
     * Sends a string to the host and returns its reply. Null uses `post_message_to_js()`.
     *
     * @var callable|null
     */
    private static $transport = null;

    /**
     * Whether the host has been asked what it supports during this request.
     *
     * @var bool
     */
    private static bool $pinged = false;

    /**
     * What the host reported, or null when there is no host listening.
     *
     * @var array<string, mixed>|null
     */
    private static ?array $hostInfo = null;

    /**
     * Replaces the function used to reach the host. For tests.
     *
     * @since 0.2.0
     *
     * @param callable|null $transport Takes and returns a string; null restores `post_message_to_js()`.
     * @return void
     */
    public static function setTransport(?callable $transport): void
    {
        self::$transport = $transport;
        self::$pinged    = false;
        self::$hostInfo  = null;
    }

    /**
     * Returns what the host reported about itself, asking it once per request.
     *
     * @since 0.2.0
     *
     * @return array<string, mixed>|null The host's reply, or null if no host is listening.
     */
    public static function hostInfo(): ?array
    {
        if (!self::$pinged) {
            self::$pinged = true;

            $reply = self::send(['action' => 'ping']);

            self::$hostInfo = null !== $reply && !empty($reply['ok']) ? $reply : null;
        }

        return self::$hostInfo;
    }

    /**
     * Whether the host can run a model.
     *
     * @since 0.2.0
     *
     * @param string $model The model ID.
     * @return bool True if a host is listening and can run that model.
     */
    public static function canRun(string $model): bool
    {
        $host = self::hostInfo();

        if (null === $host) {
            return false;
        }

        if (ModelCatalog::isBuiltin($model)) {
            return 'available' === ($host['builtin'] ?? '');
        }

        return !empty($host['webgpu']);
    }

    /**
     * Runs a job in the host and returns the OpenAI-style completion.
     *
     * @since 0.2.0
     *
     * @param array<string, mixed> $payload The OpenAI-style chat completion payload.
     * @return array<string, mixed> The completion.
     *
     * @throws RuntimeException If the host does not answer or reports an error.
     */
    public static function run(array $payload): array
    {
        $reply = self::send(['action' => 'complete', 'payload' => $payload]);

        if (null === $reply) {
            throw new RuntimeException('The WordPress Playground host page did not answer the WebLLM request.');
        }

        if (empty($reply['ok'])) {
            $error = isset($reply['error']) && is_string($reply['error']) ? $reply['error'] : 'unknown error';
            // phpcs:ignore WordPress.Security.EscapeOutput.ExceptionNotEscaped -- Exception message, not output.
            throw new RuntimeException('WebLLM error in the Playground host page: ' . $error);
        }

        return isset($reply['result']) && is_array($reply['result']) ? $reply['result'] : [];
    }

    /**
     * Sends a message to the host.
     *
     * @param array<string, mixed> $message The message, without its type.
     * @return array<string, mixed>|null The decoded reply, or null if there was none.
     */
    private static function send(array $message): ?array
    {
        $transport = self::$transport;

        if (null === $transport) {
            if (!function_exists('post_message_to_js')) {
                return null;
            }
            $transport = 'post_message_to_js';
        }

        $encoded = wp_json_encode(['type' => self::MESSAGE_TYPE] + $message);

        if (!is_string($encoded)) {
            return null;
        }

        $raw = $transport($encoded);

        // php-wasm returns '' when no listener answered and null when one threw.
        if (!is_string($raw) || '' === $raw) {
            return null;
        }

        $reply = json_decode($raw, true);

        return is_array($reply) ? $reply : null;
    }
}
