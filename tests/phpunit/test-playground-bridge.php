<?php

/**
 * Tests for the WordPress Playground host bridge.
 *
 * post_message_to_js() only exists in php-wasm, so these tests swap in a
 * fake transport that plays the host page.
 *
 * @package WordPress\WebLlmAiProvider
 */

declare(strict_types=1);

use WordPress\WebLlmAiProvider\Bridge\PlaygroundBridge;
use WordPress\WebLlmAiProvider\Models\ModelCatalog;
use WordPress\WebLlmAiProvider\Provider\WebLlmProviderAvailability;
use WordPress\WebLlmAiProvider\Worker\WorkerController;

class Test_Playground_Bridge extends WP_UnitTestCase
{
    /**
     * Messages the fake host received, decoded.
     *
     * @var list<array<string, mixed>>
     */
    private array $sent = [];

    public function set_up(): void
    {
        parent::set_up();
        $this->sent = [];
        delete_option('ai_provider_webllm_worker');
    }

    public function tear_down()
    {
        PlaygroundBridge::setTransport(null);
        wp_dequeue_script(WorkerController::HANDLE);
        wp_deregister_script(WorkerController::HANDLE);

        parent::tear_down();
    }

    /**
     * Installs a fake host that answers ping with $info and complete with $complete.
     *
     * @param array<string, mixed>|null $info     The ping reply, or null for no listener.
     * @param string|null               $complete The raw reply to complete.
     */
    private function host(?array $info, ?string $complete = null): void
    {
        PlaygroundBridge::setTransport(function (string $message) use ($info, $complete) {
            $decoded      = json_decode($message, true);
            $this->sent[] = $decoded;

            if ('ping' === $decoded['action']) {
                return null === $info ? '' : (string) wp_json_encode($info);
            }

            return $complete;
        });
    }

    public function test_no_host_without_post_message_to_js(): void
    {
        $this->assertFalse(function_exists('post_message_to_js'));
        $this->assertNull(PlaygroundBridge::hostInfo());
        $this->assertFalse(PlaygroundBridge::canRun(ModelCatalog::BUILTIN_MODEL));
    }

    public function test_no_host_when_nothing_listens(): void
    {
        $this->host(null);

        $this->assertNull(PlaygroundBridge::hostInfo());
    }

    public function test_host_is_asked_once_per_request(): void
    {
        $this->host(['ok' => true, 'builtin' => 'available', 'webgpu' => false]);

        PlaygroundBridge::hostInfo();
        PlaygroundBridge::canRun(ModelCatalog::BUILTIN_MODEL);
        PlaygroundBridge::canRun(ModelCatalog::DEFAULT_MODEL);

        $this->assertCount(1, $this->sent);
        $this->assertSame(['type' => 'ai-provider-webllm', 'action' => 'ping'], $this->sent[0]);
    }

    public function test_can_run_depends_on_what_the_host_supports(): void
    {
        $this->host(['ok' => true, 'builtin' => 'available', 'webgpu' => false]);
        $this->assertTrue(PlaygroundBridge::canRun(ModelCatalog::BUILTIN_MODEL));
        $this->assertFalse(PlaygroundBridge::canRun(ModelCatalog::DEFAULT_MODEL));

        $this->host(['ok' => true, 'builtin' => 'downloadable', 'webgpu' => true]);
        $this->assertFalse(PlaygroundBridge::canRun(ModelCatalog::BUILTIN_MODEL));
        $this->assertTrue(PlaygroundBridge::canRun(ModelCatalog::DEFAULT_MODEL));
    }

    public function test_run_returns_the_hosts_completion(): void
    {
        $completion = ['choices' => [['message' => ['content' => 'Hi'], 'finish_reason' => 'stop']]];
        $this->host(
            ['ok' => true, 'builtin' => 'available'],
            (string) wp_json_encode(['ok' => true, 'result' => $completion])
        );

        $payload = ['model' => ModelCatalog::BUILTIN_MODEL, 'messages' => [['role' => 'user', 'content' => 'Hello']]];

        $this->assertSame($completion, PlaygroundBridge::run($payload));
        $this->assertSame('complete', $this->sent[0]['action']);
        $this->assertSame($payload, $this->sent[0]['payload']);
    }

    public function test_run_reports_host_errors(): void
    {
        $this->host(['ok' => true], (string) wp_json_encode(['ok' => false, 'error' => 'quota exceeded']));

        $this->expectException(RuntimeException::class);
        $this->expectExceptionMessage('quota exceeded');

        PlaygroundBridge::run(['model' => ModelCatalog::BUILTIN_MODEL]);
    }

    public function test_run_fails_when_the_host_does_not_answer(): void
    {
        $this->host(['ok' => true], null);

        $this->expectException(RuntimeException::class);

        PlaygroundBridge::run(['model' => ModelCatalog::BUILTIN_MODEL]);
    }

    public function test_provider_is_configured_when_the_host_can_run_the_selected_model(): void
    {
        update_option(ModelCatalog::OPTION, ModelCatalog::BUILTIN_MODEL);

        $this->host(['ok' => true, 'builtin' => 'available']);
        $this->assertTrue((new WebLlmProviderAvailability())->isConfigured());

        $this->host(['ok' => true, 'builtin' => 'downloadable']);
        $this->assertFalse((new WebLlmProviderAvailability())->isConfigured());
    }

    public function test_worker_tab_is_not_loaded_when_a_host_listens(): void
    {
        wp_set_current_user(self::factory()->user->create(['role' => 'administrator']));
        update_option(WorkerController::OPTION_ENABLED, '1');
        $this->host(['ok' => true, 'builtin' => 'available']);

        WorkerController::enqueue();

        $this->assertFalse(wp_script_is(WorkerController::HANDLE, 'enqueued'));
    }
}
