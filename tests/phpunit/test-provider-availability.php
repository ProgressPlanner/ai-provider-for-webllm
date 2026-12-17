<?php

/**
 * Tests for the provider availability check.
 *
 * @package WordPress\WebLlmAiProvider
 */

declare(strict_types=1);

use WordPress\AiClient\AiClient;
use WordPress\WebLlmAiProvider\Bridge\WebLlmBridge;
use WordPress\WebLlmAiProvider\Models\ModelCatalog;
use WordPress\WebLlmAiProvider\Provider\WebLlmProvider;
use WordPress\WebLlmAiProvider\Provider\WebLlmProviderAvailability;

class Test_Provider_Availability extends WP_UnitTestCase
{
    public function set_up(): void
    {
        parent::set_up();
        delete_option('ai_provider_webllm_worker');
    }

    public function test_not_configured_without_a_worker(): void
    {
        $this->assertFalse((new WebLlmProviderAvailability())->isConfigured());
    }

    public function test_configured_while_a_worker_has_the_selected_model_loaded(): void
    {
        WebLlmBridge::heartbeat(true, ModelCatalog::selectedId());

        $this->assertTrue((new WebLlmProviderAvailability())->isConfigured());
    }

    public function test_not_configured_while_the_worker_is_still_loading(): void
    {
        WebLlmBridge::heartbeat(false, ModelCatalog::selectedId());

        $this->assertFalse((new WebLlmProviderAvailability())->isConfigured());
    }

    public function test_not_configured_when_the_worker_has_a_different_model(): void
    {
        WebLlmBridge::heartbeat(true, 'Some-Other-Model-MLC');

        $this->assertFalse((new WebLlmProviderAvailability())->isConfigured());
    }

    public function test_filter_overrides_the_result(): void
    {
        add_filter('ai_provider_webllm_available', '__return_true');
        $this->assertTrue((new WebLlmProviderAvailability())->isConfigured());
        remove_filter('ai_provider_webllm_available', '__return_true');

        WebLlmBridge::heartbeat(true, ModelCatalog::selectedId());
        add_filter('ai_provider_webllm_available', '__return_false');
        $this->assertFalse((new WebLlmProviderAvailability())->isConfigured());
        remove_filter('ai_provider_webllm_available', '__return_false');
    }

    public function test_ai_client_skips_the_provider_without_a_worker(): void
    {
        $this->assertFalse(AiClient::defaultRegistry()->isProviderConfigured(WebLlmProvider::class));

        WebLlmBridge::heartbeat(true, ModelCatalog::selectedId());

        $this->assertTrue(AiClient::defaultRegistry()->isProviderConfigured(WebLlmProvider::class));
    }
}
