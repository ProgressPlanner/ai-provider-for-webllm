<?php

/**
 * Tests for the browser built-in model option.
 *
 * @package WordPress\WebLlmAiProvider
 */

declare(strict_types=1);

use WordPress\AiClient\Providers\Models\Enums\OptionEnum;
use WordPress\WebLlmAiProvider\Metadata\WebLlmModelMetadataDirectory;
use WordPress\WebLlmAiProvider\Models\ModelCatalog;
use WordPress\WebLlmAiProvider\Settings\AdminPage;
use WordPress\WebLlmAiProvider\Worker\WorkerController;

class Test_Builtin_Model extends WP_UnitTestCase
{
    public function tear_down()
    {
        foreach ([WorkerController::HANDLE, WorkerController::BUILTIN_HANDLE] as $handle) {
            wp_dequeue_script($handle);
            wp_deregister_script($handle);
        }

        parent::tear_down();
    }

    /**
     * @param string $modelId The model ID.
     * @return list<string> The supported option names.
     */
    private function optionNames(string $modelId): array
    {
        $metadata = (new WebLlmModelMetadataDirectory())->getModelMetadata($modelId);

        return array_map(
            static function ($option): string {
                return $option->getName()->value;
            },
            $metadata->getSupportedOptions()
        );
    }

    public function test_is_builtin(): void
    {
        $this->assertTrue(ModelCatalog::isBuiltin(ModelCatalog::BUILTIN_MODEL));
        $this->assertFalse(ModelCatalog::isBuiltin(ModelCatalog::DEFAULT_MODEL));
    }

    public function test_builtin_model_can_be_saved(): void
    {
        $this->assertSame(ModelCatalog::BUILTIN_MODEL, AdminPage::sanitizeModel(ModelCatalog::BUILTIN_MODEL));
    }

    public function test_builtin_model_has_a_readable_name(): void
    {
        $metadata = (new WebLlmModelMetadataDirectory())->getModelMetadata(ModelCatalog::BUILTIN_MODEL);

        $this->assertSame(ModelCatalog::BUILTIN_MODEL, $metadata->getId());
        $this->assertSame('Browser built-in model', $metadata->getName());
    }

    public function test_builtin_model_does_not_claim_top_p(): void
    {
        $builtin = $this->optionNames(ModelCatalog::BUILTIN_MODEL);
        $webllm  = $this->optionNames(ModelCatalog::DEFAULT_MODEL);

        $this->assertContains(OptionEnum::topP()->value, $webllm);
        $this->assertNotContains(OptionEnum::topP()->value, $builtin);
        $this->assertContains(OptionEnum::outputSchema()->value, $builtin);
        $this->assertContains(OptionEnum::maxTokens()->value, $builtin);
    }

    public function test_selected_builtin_model_is_listed(): void
    {
        update_option(ModelCatalog::OPTION, ModelCatalog::BUILTIN_MODEL);

        $models = (new WebLlmModelMetadataDirectory())->listModelMetadata();

        $this->assertCount(1, $models);
        $this->assertSame(ModelCatalog::BUILTIN_MODEL, $models[0]->getId());
    }

    public function test_worker_loads_the_builtin_engine(): void
    {
        wp_set_current_user(self::factory()->user->create(['role' => 'administrator']));
        update_option(WorkerController::OPTION_ENABLED, '1');

        WorkerController::enqueue();

        $this->assertTrue(wp_script_is(WorkerController::BUILTIN_HANDLE, 'registered'));
        $this->assertContains(
            WorkerController::BUILTIN_HANDLE,
            wp_scripts()->registered[WorkerController::HANDLE]->deps
        );
    }

    public function test_settings_page_loads_the_builtin_engine(): void
    {
        AdminPage::enqueueAssets('settings_page_' . AdminPage::PAGE_SLUG);

        $this->assertTrue(wp_script_is(WorkerController::BUILTIN_HANDLE, 'registered'));
        $this->assertContains(
            WorkerController::BUILTIN_HANDLE,
            wp_scripts()->registered[AdminPage::SCRIPT_HANDLE]->deps
        );
    }
}
