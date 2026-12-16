<?php

declare(strict_types=1);

namespace WordPress\WebLlmAiProvider\Provider;

use WordPress\AiClient\Providers\Contracts\ProviderAvailabilityInterface;
use WordPress\WebLlmAiProvider\Bridge\WebLlmBridge;
use WordPress\WebLlmAiProvider\Models\ModelCatalog;

/**
 * Availability check for the WebLLM provider.
 *
 * For cloud providers "configured" means a valid API key. WebLLM has no
 * credentials; what it needs is a browser that can run the model. From PHP,
 * the only way to reach one is the worker bridge, so the provider counts as
 * configured only while a worker tab has the selected model loaded and has
 * checked in recently.
 *
 * Reporting it as configured without a worker made the AI Client pick it and
 * then fail (or block until the timeout), instead of falling back to another
 * configured provider. Sites can still override the result with the
 * `ai_provider_webllm_available` filter.
 *
 * @since 0.1.0
 */
class WebLlmProviderAvailability implements ProviderAvailabilityInterface
{
    /**
     * {@inheritDoc}
     *
     * @since 0.1.0
     */
    public function isConfigured(): bool
    {
        $available = function_exists('get_option')
            && WebLlmBridge::workerAvailable(ModelCatalog::selectedId());

        if (function_exists('apply_filters')) {
            /**
             * Filters whether the WebLLM provider is available.
             *
             * By default this is true only while a worker tab has the selected
             * model loaded and has checked in recently.
             *
             * @since 0.1.0
             * @since 0.2.0 Defaults to whether a ready worker is connected, instead of true.
             *
             * @param bool $available Whether the provider is available.
             */
            $available = (bool) apply_filters('ai_provider_webllm_available', $available);
        }

        return $available;
    }
}
